// Turns one ONE ZERO connector checking transaction into the "בנק" tab's own [type, category, description],
// with the same types and categories the manual import used. Checked on 15/12/2026 against six months of rows he had classified by hand.
// Descriptions are worded so the dashboard's display names (AUTO_NAMES in Index.html) still recognise them.
export const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

const CARD = /ישראכרט|מקס|max|כאל|cal\b|לאומי קארד|אמריקן אקספרס|דיינרס/i;
// A transfer between the owner's own accounts: the counter party holds every word of one of the profile's ownNames, in any order
// (the bank writes the family name first). A one-word name is left out: a first name alone would catch every other person who has it.
export function ownMatcher(names = []) {
  const sets = names.map((n) => norm(n).split(" ").filter(Boolean)).filter((w) => w.length >= 2);
  return { test: (cp) => sets.some((w) => w.every((x) => cp.includes(x))) };
}
const NO_OWN = ownMatcher([]);
// The categories classify() returns are his own names; each special one carries the engine's role, so onezero-sync.mjs can write
// the profile's own category for that role (lib/categories.mjs catByRole). A role the profile does not have keeps the name,
// and build-tnuot.mjs then classifies the row by its description (the starter rules), as for any bank row.
export const ROLE_OF = {
  "כבר בגיליון מהכרטיס": "card-charge", "ריבית": "interest", "מס": "tax", "חיסכון ופיקדונות": "savings", 'קרן כספית / ני"ע': "investments",
  "עמלות בנק": "bank-fees", "בין החשבונות שלי": "transfer", "משכורת": "salary", "ביטוח לאומי": "allowance", "החזר קופת חולים": "health-refund",
  "אחר": "other", "העברות מאחרים": "transfer-in", "העברות לאחרים": "transfer-out",
};
// On the day it is booked the bank sends a direct debit bare: no counter party, "Debit to " and a meaningless category. The name arrives a day later.
// Nearly every direct debit on this account is the card's daily charge, so it is held as one (not counted) until the name comes; onezero-sync.mjs then corrects the row.
export const PROVISIONAL = "חיוב כרטיס (הפרטים עוד לא הגיעו מהבנק)";

// A direct debit the bank names only by the account it is paid to (an old card of another bank, say): the profile's debitRules
// ([{ counterParty, category, description }], lib/profile.mjs) give its category and description. None by default.
export function classify(t, OWN = NO_OWN, RULES = []) {
  const cp = norm(t.counter_party), desc = norm(t.description), amt = t.charged_amount.amount, tt = norm(t.transaction_type).toUpperCase();
  const sub = norm(t.subcategory_name).toLowerCase(), cat = norm(t.category_name).toLowerCase(), all = `${cat} ${sub} ${desc} ${cp}`.toLowerCase();
  const inc = amt >= 0;
  if (sub === "transfer to a credit card company" || CARD.test(cp)) return ["כרטיס", "כבר בגיליון מהכרטיס", inc ? cp : "חיוב מ-" + (cp || "חברת אשראי")];
  if (tt === "DIRECT_DEBIT" && !cp) return ["כרטיס", "כבר בגיליון מהכרטיס", PROVISIONAL];
  // interest and the tax on it arrive under the bank's "savings" labels: they are income and tax, not an internal transfer
  if (tt === "INTEREST_SETTLEMENT" || /^interest\b/.test(desc.toLowerCase())) return [inc ? "הכנסה" : "הוצאה", "ריבית", "ריבית על פיקדון"];
  if (tt === "TAX" || /\btax\b|מס הכנסה|ניכוי מס/.test(all)) return ["הוצאה", "מס", /interest|ריבית/.test(all) ? "מס ריבית על חיסכון" : desc];
  if (tt === "DEDUCTION" || /securities deduction/.test(all)) return ["הוצאה", "מס", 'מס ני"ע' + (cp ? " " + cp : "")];
  if (sub === "transferring savings" || /savings account|deposit to savings|פיקדון|פקדון|חיסכון/.test(all)) return ["פנימי", "חיסכון ופיקדונות", inc ? "משיכה מחיסכון" : "הפקדה לחיסכון"];
  if (/securit|mutual fund|money market|investment|ני"ע|כספית/.test(all)) return ["פנימי", 'קרן כספית / ני"ע', desc || "ניירות ערך"];
  if (tt === "SUBSCRIPTION_FEE" || /subscription fee/.test(all)) return ["הוצאה", "עמלות בנק", "דמי מנוי One Zero" + (cp && cp !== "ONE" ? ` (${cp})` : "")];
  if (/זיכוי דמי מנוי/.test(cp)) return ["הוצאה", "עמלות בנק", "זיכוי דמי מנוי"];
  if (/\bfee|commission|דמי מנוי|עמלה/.test(all)) return ["הוצאה", "עמלות בנק", cp || desc];
  if (OWN.test(cp)) return ["פנימי", "בין החשבונות שלי", (inc ? "העברה מ-" : "העברה ל-") + cp];
  if (sub === "salary") return ["הכנסה", "משכורת", "משכורת " + cp];
  if (/ב[י]?טוח לאומי/.test(cp)) return ["הכנסה", "ביטוח לאומי", "העברה מ-" + cp];
  if (/קופת חולים/.test(cp)) return ["הכנסה", "החזר קופת חולים", "העברה מ" + cp];
  if (tt === "DIRECT_DEBIT") for (const r of RULES) if (cp.includes(r.counterParty)) return ["הוצאה", r.category, r.description || "חיוב מ-" + r.counterParty];
  if (/paybox/i.test(cp)) return ["הוצאה", "אחר", "PayBox"];
  if (/cheque|check deposited|צק/.test(all) && inc) return ["הכנסה", "אחר", "הפקדת צק"];
  if (cp) return inc ? ["הכנסה", "העברות מאחרים", "העברה מ-" + cp] : ["הוצאה", "העברות לאחרים", "העברה ל-" + cp];
  return [inc ? "הכנסה" : "הוצאה", "לא מסווג", desc || 'תנועה בעו"ש']; // shows up in the dashboard's "לבדיקה" for him to name
}

// A settled securities order is not in the checking ledger at all; it becomes a row of its own (money moving to or from the fund).
export function classifyOrder(o) {
  const buy = o.operation_type === "BUY";
  return ["פנימי", 'קרן כספית / ני"ע', (buy ? "קניה/" : "מכירה/") + norm(o.symbol).replace(/\s/g, "")];
}
