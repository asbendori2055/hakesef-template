// Data model v2 helpers for build-tnuot.mjs: installments and transfers between the user's own bank accounts.
// Pure functions: no sheet, no files.

function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}
const addMonths = (ym, k) => { const n = (+ym.slice(0, 4)) * 12 + (+ym.slice(5, 7) - 1) + k; return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`; };

// The scrapers write an installment's place in the memo: "תשלום 2 מתוך 3". -> { n: 2, of: 3 }, or null.
export function parseInstallment(memo) {
  const m = /תשלום\s+(\d+)\s+מתוך\s+(\d+)/.exec(String(memo ?? ""));
  if (!m) return null;
  const n = +m[1], of = +m[2];
  return of > 1 && n >= 1 && n <= of ? { n, of } : null;
}

// One id for all the installments of a purchase. The scrapers date installment n exactly n-1 months after the purchase,
// so going back n-1 months gives the purchase month for every one of them. The amount is left out: the first payment may differ by a few agorot.
export function purchaseId(company, account, merchant, iso, inst) {
  return `buy-${fnv(`${company}|${account}|${merchant}|${inst.of}|${addMonths(iso.slice(0, 7), -(inst.n - 1))}`)}`;
}

// A transfer between two of his own accounts: the same amount out of one and into another, up to `days` apart.
// rows: bank rows ({ account, amount, d: { iso }, type, cat, note, fixed }). Marks both sides as internal and returns how many pairs it found.
export function pairTransfers(rows, days = 3) {
  const open = (x) => x.type === "הוצאה" || x.type === "הכנסה" || x.type === "לא מסווג";
  const cents = (x) => Math.round(Math.abs(x.amount) * 100);
  const gap = (a, b) => Math.abs(Date.parse(a.d.iso) - Date.parse(b.d.iso)) / 86400000;
  const ins = rows.filter((x) => x.amount > 0 && open(x)), used = new Set();
  let pairs = 0;
  for (const out of rows.filter((x) => x.amount < 0 && open(x)).sort((a, b) => (a.d.iso < b.d.iso ? -1 : a.d.iso > b.d.iso ? 1 : 0))) {
    const match = ins.filter((x) => !used.has(x) && x.account !== out.account && cents(x) === cents(out) && gap(x, out) <= days)
      .sort((a, b) => gap(a, out) - gap(b, out))[0];
    if (!match) continue;
    used.add(match); pairs++;
    for (const x of [out, match]) { x.type = "פנימי"; x.cat = "בין החשבונות שלי"; x.fixed = false; x.note = [x.note, "העברה פנימית, לא נספרת (זוהתה אוטומטית)"].filter(Boolean).join(" · "); }
  }
  return pairs;
}
