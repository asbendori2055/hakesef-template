// Which rows of the "ייבוא" tab (the history import, import-history.mjs) enter "תנועות". Called by build-tnuot.mjs on every build,
// so the boundary moves by itself when the live data reaches further back. Pure function: no sheet, no files.
//
// The rule ("מפרט ייבוא CSV.md", section 8): for every source, the history stops one day before the first live transaction of that source.
//   live_start[source] = the earliest date of a live row (cards from "_moneyman", accounts from "בנק") with that source
//   an imported row enters only if its date < live_start[its source]; a source with no live rows (a closed card) has no boundary
// Around the boundary (8.2): an imported row up to 3 days before live_start whose exact amount appears in the live rows of the same source
// up to 3 days after live_start is a double of it and is left out (every live row takes one imported row at most).
// A row left out by the overlap, up to 3 days after live_start, with no live row of that amount within 3 days, is counted as boundary_missing.

const pad = (n) => String(n).padStart(2, "0");
// dd/mm/yyyy (text, as the import writes it) or a date serial -> { iso, serial, month }, the shape build-tnuot.mjs uses
export function importDate(v) {
  let y, m, d;
  if (typeof v === "number") { const t = new Date(Math.round((v - 25569) * 86400000)); y = t.getUTCFullYear(); m = t.getUTCMonth() + 1; d = t.getUTCDate(); }
  else { const x = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v ?? "").trim()); if (!x) return null; [d, m, y] = [+x[1], +x[2], +x[3]]; }
  const utc = Date.UTC(y, m - 1, d);
  return { iso: `${y}-${pad(m)}-${pad(d)}`, serial: utc / 86400000 + 25569, month: `${y}-${pad(m)}` };
}
const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const cents = (x) => Math.round(Number(x) * 100);
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// the earliest live date of every source: { source: iso }
export function liveStarts(liveRows) {
  const out = new Map();
  for (const x of liveRows) if (x?.d?.iso && x.source && (!out.has(x.source) || x.d.iso < out.get(x.source))) out.set(x.source, x.d.iso);
  return out;
}

// values: the rows of 'ייבוא'!A2:Q. liveRows: the rows build-tnuot built from "_moneyman" and "בנק" ({ d: { iso }, source, amount }).
// opts.ruleMap: merchant -> category (the owner's "קטגוריות" rules; anything with get()); a rule wins over the imported category, but never on a "פנימי" or "כרטיס" row.
// opts.starter(desc, { amount, bank }): the categories engine's starter rule, for a row that is still "לא מסווג" (no rule, no category in the file);
// never one that would make the row internal.
// opts.typeFor(cat, type, amount): the type after a category change (build-tnuot's own). opts.accountOf(source): the bank account id, if any.
// Returns { rows, stats }: rows in build-tnuot's shape (fixed = false), stats = { import, import_overlap, import_boundary, boundary_missing, bad }.
export function mergeImported(values, liveRows, opts = {}) {
  const ruleMap = opts.ruleMap ?? new Map(), starter = opts.starter ?? (() => ""), typeFor = opts.typeFor ?? ((c, t) => t), accountOf = opts.accountOf ?? (() => null);
  const starts = liveStarts(liveRows);
  const stats = { import: 0, import_overlap: 0, import_boundary: 0, boundary_missing: 0, bad: 0 };
  const liveBySource = new Map();
  for (const x of liveRows) { if (!liveBySource.has(x.source)) liveBySource.set(x.source, []); liveBySource.get(x.source).push(x); }

  const parsed = [];
  for (const r of values) {
    const [date, bill, , source, desc, amount, type, cat, n, of, buy, note, id] = r;
    if (!date && !id) continue;
    const d = importDate(date), src = norm(source), mid = norm(id);
    if (!d || !src || !mid || amount === "" || amount == null || !Number.isFinite(Number(amount))) { stats.bad++; continue; }
    const b = importDate(bill);
    parsed.push({ d, src, desc: norm(desc), amount: Number(amount), type: norm(type), cat: norm(cat) || "לא מסווג", n, of, buy: norm(buy), note: norm(note), id: mid, bill: b ? b.iso : d.iso });
  }

  const kept = [];
  for (const x of parsed) {
    const ls = starts.get(x.src);
    if (ls && x.d.iso >= ls) {
      stats.import_overlap++;
      if (gap(ls, x.d.iso) <= 3) {
        const near = (liveBySource.get(x.src) ?? []).some((l) => cents(l.amount) === cents(x.amount) && Math.abs(gap(l.d.iso, x.d.iso)) <= 3);
        if (!near) stats.boundary_missing++;
      }
      continue;
    }
    kept.push(x);
  }
  // the boundary doubles: the latest imported rows first, each live row used once
  const used = new Set(), drop = new Set();
  const nearEdge = kept.filter((x) => starts.has(x.src) && gap(x.d.iso, starts.get(x.src)) <= 3)
    .sort((a, b) => (a.d.iso < b.d.iso ? 1 : a.d.iso > b.d.iso ? -1 : a.id < b.id ? -1 : 1));
  for (const x of nearEdge) {
    const ls = starts.get(x.src);
    const hit = (liveBySource.get(x.src) ?? []).filter((l) => !used.has(l) && cents(l.amount) === cents(x.amount) && l.d.iso >= ls && gap(ls, l.d.iso) <= 3)
      .sort((a, b) => (a.d.iso < b.d.iso ? -1 : a.d.iso > b.d.iso ? 1 : 0))[0];
    if (hit) { used.add(hit); drop.add(x); stats.import_boundary++; }
  }

  const rows = [];
  for (const x of kept) {
    if (drop.has(x)) continue;
    let { cat, type } = x;
    const locked = type === "פנימי" || type === "כרטיס";
    const rule = locked ? null : ruleMap.get(x.desc);
    if (rule && rule !== cat) { cat = rule; type = typeFor(cat, type, x.amount); }
    else if (!rule && !locked && cat === "לא מסווג") {
      const s = starter(x.desc, { amount: x.amount, bank: !!accountOf(x.src) });
      // only a spending/income category: the import already decided what is internal (rule 6, card-charge cycles), and an
      // unmatched card charge stays counted ("חיוב כרטיס בלי פירוט בקובץ"), so a starter rule never makes a row פנימי or כרטיס
      const t = s ? typeFor(s, type, x.amount) : "";
      if (s && t !== "פנימי" && t !== "כרטיס") { cat = s; type = t; }
    }
    const inst = x.n !== "" && x.n != null && x.of !== "" && x.of != null ? `${x.n}/${x.of}` : "";
    const account = accountOf(x.src);
    rows.push({ d: x.d, source: x.src, desc: x.desc, amount: x.amount, type, cat, fixed: false, note: x.note, id: x.id, bill: x.bill, inst, buy: x.buy,
      ...(account ? { account } : {}), imported: true });
  }
  stats.import = rows.length;
  return { rows, stats };
}
