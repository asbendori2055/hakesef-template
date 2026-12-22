// The category engine: which categories exist (name, group, kind, counted, fixed, colour, icon, role) and the starter rules
// that name a merchant before the owner has taught the system anything.
//
// Where the definitions come from (profile.json, key "categories"):
//   missing                      -> config/categories.json and config/starter-rules.csv (the template defaults)
//   { "file": "<path>" }         -> another definitions file, relative to the code folder
//   { "defs": [ ... ] }          -> the definitions written in the profile itself (an installation with its own list)
//   { "starterRules": null }     -> no starter rules: only the owner's own rules ("קטגוריות" tab) and comments name a merchant
//
// Priority, as written in the template's spec ("קטגוריות - הסבר.md"): the owner's own rule (exact) always wins; among the starter rules,
// an exact match first, then the longest pattern, then starts-with before contains, then the file's order.
// Two conditions the spec recommends: a rule for a card-charge or a transfer category applies only to bank rows,
// and an income category matched on a debit becomes the category's "onDebit" (or the rule is skipped).
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const UNCLASSIFIED = "לא מסווג";

// ---------- text ----------
export const norm = (s) => String(s ?? "").toLowerCase()
  .replace(/["'`׳״’]/g, "")
  .replace(/[-־–_.:\/,()]/g, " ")
  .replace(/\s+/g, " ").trim();

// RFC 4180: quoted fields, doubled quotes, commas and line breaks inside quotes. A leading BOM is dropped.
export function parseCsv(text) {
  const s = String(text).replace(/^﻿/, ""), out = [];
  let row = [], f = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(f); f = "";
      if (row.some((x) => x !== "")) out.push(row);
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some((x) => x !== "")) out.push(row);
  return out;
}

// ---------- the Lucide-style icon names of the template -> the icons the dashboard draws (CI in Index.html) ----------
const ICON = {
  home: "home", "building-2": "home", zap: "spark", droplet: "dot", flame: "spark", users: "home", wifi: "screen", "shield-home": "shield", sofa: "home",
  fuel: "car", "shield-car": "shield", "clipboard-check": "car", wrench: "car", parking: "car", "alert-triangle": "tax",
  bone: "heart", stethoscope: "cross", tag: "shield", paw: "heart",
  "shopping-cart": "basket", utensils: "cup", bus: "car", pill: "cross", shirt: "shirt", ticket: "star", repeat: "screen", gift: "gift", smartphone: "phone",
  package: "cart", sparkles: "spark", plane: "star", "heart-pulse": "shield",
  briefcase: "salary", landmark: "bank", undo: "arrow", percent: "save", "plus-circle": "salary",
  "credit-card": "bank", "arrow-left-right": "arrow", "piggy-bank": "save",
  receipt: "bank", banknote: "salary", send: "arrow", "shield-question": "shield", scale: "tax", "help-circle": "q",
};
const DRAWN = new Set(["heart", "cart", "cross", "ball", "cup", "shirt", "screen", "basket", "car", "home", "spark", "gift", "book", "star", "phone", "arrow", "bank", "tax", "shield", "q", "salary", "save", "dot"]);
const iconOf = (x) => (DRAWN.has(x) ? x : ICON[x] || "dot");
const KINDS = new Set(["expense", "income", "internal"]);

// One definition, checked and completed. Unknown fields are dropped.
function clean(c, groups) {
  const name = String(c?.name ?? "").trim();
  if (!name) return null;
  const kind = KINDS.has(c.kind) ? c.kind : "expense";
  const g = groups.get(String(c.group ?? ""));
  return {
    name, group: String(c.group ?? ""), kind,
    counted: c.counted === false || kind === "internal" || g?.counted === false ? false : true,
    fixed: c.fixed === "bank" ? "bank" : !!c.fixed, nofix: !!c.nofix, // "bank": fixed only when the bank import names it (his system before the template)
    color: /^#[0-9a-f]{6}$/i.test(c.color ?? "") ? c.color : "",
    icon: iconOf(String(c.icon ?? "")),
    role: c.role ? String(c.role) : "",
    onDebit: c.onDebit ? String(c.onDebit) : "",
  };
}

// ---------- definitions ----------
// spec: profile.categories (see the top of this file). Returns { defs, byName, groups, rulesPath, source }.
export function loadDefinitions(spec, root = ROOT) {
  const at = (p) => (isAbsolute(p) ? p : join(root, p));
  let doc, source;
  if (spec && Array.isArray(spec.defs)) { doc = { categories: spec.defs, groups: spec.groups || [] }; source = "profile"; }
  else {
    const file = at(spec?.file || "config/categories.json");
    doc = JSON.parse(readFileSync(file, "utf-8")); source = spec?.file || "config/categories.json";
  }
  const groups = new Map((doc.groups || []).map((g) => [String(g.name), { name: String(g.name), counted: g.counted !== false, order: Number(g.order) || 0 }]));
  const defs = [], byName = new Map();
  for (const c of doc.categories || []) {
    const d = clean(c, groups);
    if (d && !byName.has(d.name)) { defs.push(d); byName.set(d.name, d); }
  }
  if (!byName.has(UNCLASSIFIED)) { const d = clean({ name: UNCLASSIFIED, kind: "expense", icon: "q", color: "#fbb315" }, groups); defs.push(d); byName.set(d.name, d); }
  const rulesPath = spec && "starterRules" in spec ? (spec.starterRules ? at(spec.starterRules) : null) : at("config/starter-rules.csv");
  return { defs, byName, groups: [...groups.values()].sort((a, b) => a.order - b.order), rulesPath, source };
}

// ---------- starter rules ----------
const TYPES = new Set(["exact", "starts-with", "contains"]);
// rows of the CSV (header: pattern, match type, category, note) -> rules. A rule naming a category that does not exist is dropped and counted.
export function readRules(text, byName) {
  const rows = parseCsv(text), head = (rows.shift() || []).map((h) => h.trim().toLowerCase());
  const ix = (n) => head.indexOf(n);
  const [ip, it, ic] = [ix("pattern"), ix("match type"), ix("category")];
  const rules = [], dropped = [];
  rows.forEach((r, i) => {
    const pattern = String(r[ip] ?? "").trim(), type = String(r[it] ?? "").trim().toLowerCase(), category = String(r[ic] ?? "").trim();
    if (!pattern || !TYPES.has(type)) { dropped.push(i + 2); return; }
    if (byName && !byName.has(category)) { dropped.push(i + 2); return; }
    const p = norm(pattern);
    if (p) rules.push({ pattern, p, type, category, order: i });
  });
  return { rules, dropped };
}

const RANK = { exact: 3, "starts-with": 2, contains: 1 };
const better = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

// description -> the best starter rule, or null. ctx: { amount, bank } for the two conditions; byName to read them.
export function bestRule(description, rules, ctx = {}, byName = null) {
  const d = norm(description);
  if (!d) return null;
  let best = null;
  for (const r of rules) {
    const hit = r.type === "exact" ? d === r.p : r.type === "starts-with" ? d.startsWith(r.p) : d.includes(r.p);
    if (!hit) continue;
    let category = r.category;
    const def = byName?.get(category);
    if (def) {
      if ((def.role === "card-charge" || def.role === "transfer") && ctx.bank === false) continue; // only on a bank row
      if (def.kind === "income" && typeof ctx.amount === "number" && ctx.amount < 0) {
        if (!def.onDebit || !byName.has(def.onDebit)) continue;
        category = def.onDebit;
      }
    }
    const key = [r.type === "exact" ? 1 : 0, r.p.length, RANK[r.type], -r.order];
    if (!best || better(key, best.key)) best = { r, category, key };
  }
  return best ? { category: best.category, rule: best.r } : null;
}

// ---------- the engine for one installation ----------
// personal: rows of the "קטגוריות" tab ([merchant, category]); matched exactly after whitespace is collapsed, as before.
export function makeEngine(spec, personal = [], root = ROOT) {
  const D = loadDefinitions(spec, root);
  let rules = [], dropped = [];
  if (D.rulesPath && existsSync(D.rulesPath)) ({ rules, dropped } = readRules(readFileSync(D.rulesPath, "utf-8"), D.byName));
  const ws = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const mine = new Map(personal.filter((r) => r[0]).map((r) => [ws(r[0]), ws(r[1])]));
  const def = (cat) => D.byName.get(cat);
  const roleMap = new Map(); for (const d of D.defs) if (d.role && !roleMap.has(d.role)) roleMap.set(d.role, d.name);
  return {
    ...D, rules, dropped,
    // the owner's own rule for this exact merchant, or ""
    personal: (desc) => mine.get(ws(desc)) || "",
    // the starter rules' category, or ""
    starter: (desc, ctx) => bestRule(desc, rules, ctx, D.byName)?.category || "",
    isInternal: (cat) => def(cat)?.kind === "internal",
    isIncome: (cat) => def(cat)?.kind === "income",
    isFixed: (cat) => !!def(cat)?.fixed, // true or "bank": for a bank row named by the import
    noFix: (cat) => !!def(cat)?.nofix,
    groupOf: (cat) => def(cat)?.group || "",
    catByRole: (role) => roleMap.get(role) || null,
    // The type follows the category (same rule in the dashboard): an internal category is never counted
    // ("כרטיס" for a card charge, "פנימי" for the rest), and leaving one returns the type by the amount's sign.
    typeFor(cat, type, amt) {
      const d = def(cat);
      if (d?.kind === "internal") return d.role === "card-charge" ? "כרטיס" : "פנימי";
      if (type === "פנימי" || type === "כרטיס") return amt >= 0 ? "הכנסה" : "הוצאה";
      return type;
    },
    // what the dashboard needs, small enough for one cell of "_מצב": [name, group, kind, counted, fixed, nofix, colour, icon, role]
    forPage: () => D.defs.map((d) => [d.name, d.group, d.kind, d.counted ? 1 : 0, d.fixed === true ? 1 : 0, d.nofix ? 1 : 0, d.color, d.icon, d.role]),
  };
}
