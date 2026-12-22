// The profile: everything that is personal to the one who runs the system (accounts, card numbers, which features are on).
// Read from profile.json next to the code (see profile.example.json). The code itself holds none of these values.
import { existsSync, readFileSync } from "node:fs";
import { PROFILE_PATH } from "./paths.mjs";
import { SETTINGS_TAB, FEATURE_KEYS, HOUSEHOLD_KEYS, cellBool } from "./settings-defaults.mjs";

if (!existsSync(PROFILE_PATH)) {
  console.error("PROFILE_MISSING: copy profile.example.json to profile.json and fill it in");
  process.exit(3);
}
const raw = JSON.parse(readFileSync(PROFILE_PATH, "utf-8"));
const accounts = Array.isArray(raw.accounts) ? raw.accounts : [];
const features = raw.features ?? {};
const tri = (v) => (typeof v === "boolean" ? v : null);

export const profile = {
  displayName: String(raw.displayName ?? ""),
  // how the owner's own name appears in bank transfer texts ("העברה מ- X ל- <her name>" is money coming in). Default: the display name
  ownNames: (Array.isArray(raw.ownNames) ? raw.ownNames : [raw.displayName]).map((x) => String(x ?? "").trim()).filter(Boolean),
  // names the bank cuts at 20 characters or writes joined: [as written, as shown], matched as a whole word
  nameFixes: (Array.isArray(raw.nameFixes) ? raw.nameFixes : []).filter((f) => Array.isArray(f) && f.length === 2).map((f) => [String(f[0]), String(f[1])]),
  // her own line in the budget tab's note (why a category's target is what it is); up to 400 characters, empty by default
  budgetNote: String(raw.budgetNote ?? "").trim().slice(0, 400),
  accounts,
  banks: accounts.filter((a) => a.kind === "bank"),
  cards: accounts.filter((a) => a.kind === "card"),
  features: {
    oneZeroConnector: !!features.oneZeroConnector,
    holdings: !!features.holdings,
    moneyMarketFund: features.moneyMarketFund || null, // { number: <fund number on funder.co.il> } or null
    creditOffers: !!features.creditOffers,
    allowance: !!features.allowance,
    // package 4: planned charges (rent, bills, car, dog), the "חיובים מתוכננים" tab, column P of תנועות and the household cards. Off = nothing changes
    household: !!features.household,
  },
  // what the household has, for the dashboard's cards: true = always show, false = never, null (default) = when the data has it
  household: { housing: tri(raw.household?.housing), car: tri(raw.household?.car), dog: tri(raw.household?.dog) },
  // the category definitions and starter rules (lib/categories.mjs); missing = the template defaults in config/
  categories: raw.categories && typeof raw.categories === "object" ? raw.categories : undefined,
  // categories that are never named in an alert
  privateCategories: Array.isArray(raw.privateCategories) ? raw.privateCategories.map(String) : [],
  // the dashboard's own display names, links and fees (dashboard/Index.html useDisplay): passed as they are, checked by the dashboard. null = none
  display: raw.display && typeof raw.display === "object" && !Array.isArray(raw.display) ? raw.display : null,
  // the dashboard's icon: the file id of icon-192.png in her own Drive, shared by link. Empty = no icon of its own
  dashboardIcon: /^[\w-]{10,100}$/.test(String(raw.dashboardIcon ?? "").trim()) ? String(raw.dashboardIcon).trim() : "",
  // One Zero: holdings she records by hand (frozen, not counted), by symbol; and a direct debit the bank names only by the account it comes from
  // (lib/onezero-classify.mjs): [{ counterParty: words in it, category, description }]. Both empty by default
  frozenHoldings: Array.isArray(raw.frozenHoldings) ? raw.frozenHoldings.map((x) => String(x ?? "").trim()).filter(Boolean) : [],
  debitRules: (Array.isArray(raw.debitRules) ? raw.debitRules : []).filter((r) => r && typeof r === "object" && String(r.counterParty ?? "").trim() && String(r.category ?? "").trim())
    .map((r) => ({ counterParty: String(r.counterParty).trim(), category: String(r.category).trim(), description: String(r.description ?? "").trim() })),
};

// The dashboard's settings screen keeps its feature switches in the sheet's "הגדרות" tab (lib/settings-defaults.mjs FEATURE_KEYS, HOUSEHOLD_KEYS).
// A value set there wins over profile.json; a missing tab, row or empty value keeps profile.json. Read once when a script starts.
// Not read: without a sheet (no secrets/sheets.json, or a test's own secrets folder), and in a --dry-run that is not a replay on a backup
// (nightly.mjs --dry-run itself must not reach the real sheet; its steps run with the fake sheets and SAFETY_BACKUP, and read the backup's tab).
async function sheetSettings() {
  if (process.argv.includes("--dry-run") && !process.env.SAFETY_BACKUP) return {};
  try {
    const { getValues } = await import("./sheets.mjs");
    const late = new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 15000).unref());
    const rows = await Promise.race([getValues(`'${SETTINGS_TAB}'!A2:B`), late]);
    return Object.fromEntries((rows ?? []).filter((r) => r[0]).map((r) => [String(r[0]), r[1]]));
  } catch { return {}; }
}
const fromSheet = await sheetSettings();
for (const [key, name] of Object.entries(FEATURE_KEYS)) { const v = cellBool(fromSheet[key]); if (v !== null) profile.features[name] = v; }
for (const [key, name] of Object.entries(HOUSEHOLD_KEYS)) { const v = cellBool(fromSheet[key]); if (v !== null) profile.household[name] = v; }

// the display name of the (first) bank account: the "source" its rows carry in the תנועות tab
export const BANK_SOURCE = profile.banks[0]?.source ?? 'עו"ש';

// cards: which company a scraped row belongs to, and the source name shown for it.
// moneyman's row hash carries the company id ("…_max_…"); a row without one is recognised by the card's last digits.
const companies = [...new Set(profile.cards.map((c) => String(c.company)).filter(Boolean))];
const hashRe = companies.length ? new RegExp(`_(${companies.map((c) => c.replace(/[^\w-]/g, "")).join("|")})_`) : null;
const byDigits = new Map(profile.cards.filter((c) => c.last4).map((c) => [String(c.last4), String(c.company)]));
export function cardCompany(hash, account) {
  return (hashRe?.exec(String(hash)) ?? [])[1] ?? byDigits.get(String(account)) ?? "card";
}
export const CARD_SOURCE = Object.fromEntries(profile.cards.map((c) => [String(c.company), String(c.source)]));

// ---------- data model v2 ----------
// bank accounts: the id written in column H of the "בנק" tab -> the source name its rows carry. An empty cell is the first bank account.
export const DEFAULT_BANK = String(profile.banks[0]?.id ?? "bank");
const bankById = new Map(profile.banks.map((b) => [String(b.id), String(b.source)]));
export const bankSourceOf = (id) => bankById.get(String(id)) ?? BANK_SOURCE;
const bankSources = new Set(profile.banks.map((b) => String(b.source)));
// the one test for "is this row from a bank account" (every bank source in the profile; by convention their names start with עו"ש)
export const isBank = (source) => bankSources.has(String(source)) || String(source).includes('עו"ש');

// one card of the profile: by company and last digits, or the company's only card
function cardOf(company, account) {
  const same = profile.cards.filter((c) => String(c.company) === String(company));
  return same.find((c) => String(c.last4) === String(account)) ?? (same.length === 1 ? same[0] : null);
}
// the source name of a specific card (two cards of one company can carry different names); null when the profile does not know the card
export const cardSource = (company, account) => { const c = cardOf(company, account); return c ? String(c.source) : null; };

// When a purchase is charged to the bank. A card billed at once (or one the profile says nothing about): the purchase date itself.
// A card billed monthly: the first billing day after the cycle that holds the purchase closes.
//   billingDay  the day of the month the bank is charged
//   closingDay  the last purchase day of a cycle (optional; without it a purchase is charged on the next billing day after it)
const ymd = (y, m, d) => { const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10); };
const nextOn = (iso, day, inclusive) => { // the first date with this day of month after iso (or on it)
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1, here = ymd(y, m, day);
  return here > iso || (inclusive && here === iso) ? here : ymd(y, m + 1, day);
};
export function billingDate(company, account, iso) {
  const c = cardOf(company, account), day = Number(c?.billingDay);
  if (!c || c.billing !== "monthly" || !(day >= 1 && day <= 31)) return iso;
  const close = Number(c.closingDay);
  return close >= 1 && close <= 31 ? nextOn(nextOn(iso, close, true), day, false) : nextOn(iso, day, false);
}
