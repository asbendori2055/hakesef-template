// The category engine against the template's acceptance list ("קטגוריות - הסבר.md", sections 3-5): the 18 longest-wins pairs,
// the 8 exact rules, the trap descriptions and the two conditions (bank only, direction). Offline, no sheet, no profile.
// Usage: node tools/safety/categories-test.mjs   (exit 0 = all passed)
import { readFileSync } from "node:fs";
import { makeEngine, readRules, parseCsv, norm, bestRule } from "../../lib/categories.mjs";

let fail = 0, pass = 0;
const eq = (what, got, want) => { if (got === want) pass++; else { fail++; console.log(`FAIL ${what}: got "${got}", want "${want}"`); } };
const ne = (what, got, not) => { if (got !== not) pass++; else { fail++; console.log(`FAIL ${what}: got the trap category "${got}"`); } };

const E = makeEngine(undefined); // the template defaults
const cat = (d, ctx = { amount: -100, bank: false }) => E.starter(d, ctx) || "לא מסווג";

// the files themselves
eq("definitions", E.defs.length, 45);
eq("rules read", E.rules.length, 475);
eq("rules dropped", E.dropped.length, 0);
const counts = E.rules.reduce((o, r) => ((o[r.type] = (o[r.type] || 0) + 1), o), {});
eq("contains", counts.contains, 463); eq("exact", counts.exact, 8); eq("starts-with", counts["starts-with"], 4);
const unknown = E.rules.filter((r) => !E.byName.has(r.category)); eq("rules naming a missing category", unknown.length, 0);

// 18 pairs: the short pattern is inside the long one, the categories differ; the long one must win
const PAIRS = [
  ["רמי לוי", "סופר"], ["רמי לוי תקשורת", "סלולר"],
  ["אמישראגז", "גז"], ["אמישראגז אנרג'י", "חשמל"], ["אמישראגז חשמל", "חשמל"],
  ["פזגז", "גז"], ["פזגז חשמל", "חשמל"],
  ["בזק", "אינטרנט וטלוויזיה"], ["BEZEQ", "אינטרנט וטלוויזיה"], ["בזק אנרג'י", "חשמל"], ["BEZEQ ENERGY", "חשמל"],
  ["סלקום", "סלולר"], ["סלקום אנרג'י", "חשמל"], ["סלקום TV", "אינטרנט וטלוויזיה"],
  ["פרטנר", "סלולר"], ["פרטנר פאוור", "חשמל"], ["פרטנר TV", "אינטרנט וטלוויזיה"],
  ["יאנגו", "תחבורה ציבורית ומוניות"], ["YANGO", "תחבורה ציבורית ומוניות"], ["יאנגו דלי", "סופר"], ["YANGO DELI", "סופר"],
  ["וולט", "מסעדות ובתי קפה"], ["WOLT", "מסעדות ובתי קפה"], ["וולט מרקט", "סופר"], ["WOLT MARKET", "סופר"],
  ["קופיקס", "מסעדות ובתי קפה"], ["סופר קופיקס", "סופר"],
  ["פוקס", "ביגוד"], ["פוקס הום", "תחזוקה וריהוט"],
  ["AMAZON", "קניות כלליות ואונליין"], ["AMAZON PRIME", "מנויים ודיגיטל"],
  ["אגרת", "מיסים ואגרות"], ["אגרת רישוי", "טסט ורישוי"],
];
// each pattern inside a longer made-up description (as a card statement writes it)
for (const [p, want] of PAIRS) eq(`pair "${p}"`, cat(`${p} סניף 12`), want);

// the 8 exact rules: the bare word matches, the word inside a longer text does not take the exact rule's category
const EXACT = E.rules.filter((r) => r.type === "exact");
eq("exact patterns", EXACT.map((r) => r.pattern).sort().join(","), ["פז", "TEN", "HOT", "YES", "AIG", "אגד", "ACE", "BIT"].sort().join(","));
for (const r of EXACT) {
  const ctx = { amount: -50, bank: true };
  eq(`exact "${r.pattern}"`, cat(r.pattern, ctx), r.category);
  eq(`exact "${r.pattern}" lower-case`, cat(r.pattern.toLowerCase(), ctx), r.category);
}

// traps: words the file left out on purpose (section 3.א); none may land in the category the short word would give
ne("הוטל מונטיפיורי", cat("הוטל מונטיפיורי"), "אינטרנט וטלוויזיה");
ne("HOTELS.COM", cat("HOTELS.COM"), "אינטרנט וטלוויזיה");
ne("מיכאל שיפוצים", cat("מיכאל שיפוצים", { amount: -100, bank: true }), "חיוב כרטיס אשראי");
ne("באגט הזהב", cat("באגט הזהב"), "אינטרנט וטלוויזיה");
eq("מחסני חשמל", cat("מחסני חשמל") === "חשמל", false);
eq("דלק מוטורס", cat("דלק מוטורס") === "דלק", false);
ne("FACEBOOK ADS", cat("FACEBOOK ADS"), cat("ACE"));
ne("YES PLANET", cat("YES PLANET"), "אינטרנט וטלוויזיה");
ne("מקס סטוק", cat("מקס סטוק", { amount: -100, bank: true }), "חיוב כרטיס אשראי");
ne("TENNIS CLUB", cat("TENNIS CLUB"), cat("TEN"));
ne("ביטוח ישיר", cat("ביטוח ישיר", { amount: -100, bank: true }), cat("BIT", { amount: -100, bank: true }));

// conditions: a card-charge rule only on a bank row; an income rule on a debit becomes the category's onDebit
eq("card charge on a bank row", cat("ישראכרט חיוב חודשי", { amount: -3000, bank: true }), "חיוב כרטיס אשראי");
ne("card charge rule on a card row", cat("ישראכרט חיוב חודשי", { amount: -3000, bank: false }), "חיוב כרטיס אשראי");
eq("ביטוח לאומי credit", cat("ביטוח לאומי", { amount: 1500, bank: true }), "הכנסות נוספות");
eq("no allowance category", !!(E.byName.has("קצבאות") || E.catByRole("allowance")), false);
eq("ביטוח לאומי debit", cat("ביטוח לאומי", { amount: -300, bank: true }), "מיסים ואגרות");

// priority: exact over a longer contains, then length, then starts-with over contains, then file order
{
  const by = new Map([["א", { name: "א", kind: "expense" }], ["ב", { name: "ב", kind: "expense" }], ["ג", { name: "ג", kind: "expense" }]]);
  const csv = "pattern,match type,category,note\nabc,contains,א,\nabc,starts-with,ב,\nab,exact,ג,\nabcd,contains,ב,\nxy,contains,א,\nxy,contains,ב,\n";
  const { rules } = readRules(csv, by);
  const t = (d) => bestRule(d, rules)?.category || "לא מסווג";
  eq("exact wins", t("ab"), "ג");
  eq("starts-with over contains, same length", t("abc 1"), "ב");
  eq("longer wins", t("1 abcd"), "ב");
  eq("file order", t("1 xy"), "א");
}

// helpers
eq("norm", norm(` מקס-איט  "בע'מ" `), "מקס איט בעמ");
eq("csv quotes", JSON.stringify(parseCsv('a,"b, ""c""",d\r\n')), JSON.stringify([["a", 'b, "c"', "d"]]));

// a profile with its own list and no starter rules: nothing named by the template, types follow the profile's kinds
{
  const own = makeEngine({ starterRules: null, defs: [{ name: "כבר בגיליון מהכרטיס", kind: "internal", role: "card-charge" }, { name: "בין החשבונות שלי", kind: "internal", role: "transfer" }, { name: "משכורת", kind: "income", fixed: true }] },
    [["  שופרסל  דיל ", "סופר ומכולת"]]);
  eq("own: no starter rules", own.rules.length, 0);
  eq("own: personal rule, whitespace", own.personal("שופרסל דיל"), "סופר ומכולת");
  eq("own: card type", own.typeFor("כבר בגיליון מהכרטיס", "הוצאה", -10), "כרטיס");
  eq("own: internal type", own.typeFor("בין החשבונות שלי", "הוצאה", -10), "פנימי");
  eq("own: leaving internal", own.typeFor("משכורת", "פנימי", 10), "הכנסה");
  eq("own: role", own.catByRole("card-charge"), "כבר בגיליון מהכרטיס");
  eq("own: missing role", own.catByRole("interest"), null);
  eq("own: group empty", own.groupOf("משכורת"), "");
}
eq("template: role", E.catByRole("card-charge"), "חיוב כרטיס אשראי");
eq("template: group", E.groupOf("שכירות"), "דיור");
eq("template: internal not counted", E.byName.get("חיסכון והשקעות").counted, false);

// One Zero rows (lib/onezero-classify.mjs → onezero-sync.mjs): his category names become the profile's own through the role
{
  const { classify, ownMatcher, ROLE_OF } = await import("../../lib/onezero-classify.mjs");
  const T = makeEngine(undefined), asCat = (c) => (ROLE_OF[c] && T.catByRole(ROLE_OF[c])) || c;
  const t = (cp, amount, extra = {}) => ({ counter_party: cp, description: "", charged_amount: { amount }, transaction_type: "PAYMENT", subcategory_name: "", category_name: "", ...extra });
  eq("onezero: card charge → template's card-charge category", asCat(classify(t("ישראכרט", -500))[1]), T.catByRole("card-charge"));
  eq("onezero: salary → template's salary category", asCat(classify(t("מעסיק", 9000, { subcategory_name: "salary" }))[1]), T.catByRole("salary"));
  eq("onezero: no allowance role in the template → the name stays (starter rules decide)", asCat(classify(t("ביטוח לאומי", 300))[1]), "ביטוח לאומי");
  const own = ownMatcher(["דנה לדוגמה"]);
  eq("onezero: own transfer, family name first", classify(t("לדוגמה דנה", -100), own)[1], "בין החשבונות שלי");
  eq("onezero: a stranger with the same first name is not own", classify(t("דנה אחרת", -100), own)[1], "העברות לאחרים");
  eq("onezero: a one-word own name is not used for the bank", classify(t("דנה כהן", -100), ownMatcher(["דנה"]))[1], "העברות לאחרים");
  eq("onezero: no own names → never own", classify(t("לדוגמה דנה", -100))[1], "העברות לאחרים");
}

console.log(fail ? `categories-test: ${fail} FAILED, ${pass} passed` : `categories-test: all ${pass} passed`);
process.exit(fail ? 1 : 0);
