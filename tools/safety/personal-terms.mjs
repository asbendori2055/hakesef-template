// Personal terms of one private install, built AT RUNTIME and kept in memory only. Nothing here is written to disk,
// and no value is printed: callers report the kind and a masked hint, never the term.
//   import { loadPersonalTerms } from './personal-terms.mjs';
//   const terms = loadPersonalTerms({ source, extra, genericFrom });   // terms.summary = { kind: count }
// source:      the private install to read (default: env TEMPLATE_PRIVATE_SOURCE; none = no personal terms).
// extra:       optional text file, one term per line (# comments and blank lines ignored).
// genericFrom: the folder being scanned; strings that also appear in its generic starter files
//              (config/starter-rules.csv, config/categories.json) are not personal and are dropped.
// exclude:     kinds to leave out (scan-web drops 'deployment id': its own config.js must carry it).
// What is read from the source (and nothing else): profile.json, secrets/sheets.json, secrets/telegram-chat.txt,
// every .clasp.json, web/src/config.js, web/dist/config.js, the newest 3 secrets/output/*.json, the newest
// secrets/backups/sheet-*.json, secrets/seed-personal.json, the source repo's git user.name / user.email, and the
// Windows user name in the source path. Never config.jsonc, sheets-key.json, telegram-token.txt, *.dpapi,
// secrets/onezero*, or anything under יומן יומי/.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const NEVER = /(^|[\\/])(config\.jsonc|sheets-key\.json|telegram-token\.txt|[^\\/]*\.dpapi|onezero[^\\/]*|יומן יומי)([\\/]|$)/i;
const HEB = /[֐-׿]/;

function readSafe(p) {
  if (NEVER.test(p)) throw new Error('personal-terms: refused to read a protected file');
  try { return readFileSync(p, 'utf-8').replace(/^﻿/, ''); } catch { return null; }
}
function jsonSafe(p) { const t = readSafe(p); if (t == null) return null; try { return JSON.parse(t); } catch { return null; } }
function newest(dir, re, n) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => re.test(f)).map((f) => join(dir, f))
    .map((p) => ({ p, t: statSync(p).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, n).map((x) => x.p);
}
function findFiles(root, name, depth = 4, out = []) {
  let ents; try { ents = readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = join(root, e.name);
    if (e.isDirectory()) {
      if (depth <= 0 || /^(\.git|node_modules|node|secrets|יומן יומי)$/i.test(e.name)) continue;
      findFiles(p, name, depth - 1, out);
    } else if (e.name === name) out.push(p);
  }
  return out;
}
const norm = (s) => String(s).normalize('NFC').replace(/\s+/g, ' ').trim();
const isDateLike = (s) => /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(s) || /^\d{4}-\d{2}-\d{2}T/.test(s);
const isNumberLike = (s) => /^[-+₪$€%\d\s.,:()]+$/.test(s);

/** An amount with non-zero cents, as a whole-token regex that also accepts thousands separators. */
function amountTerm(n) {
  const v = Math.abs(Number(String(n).replace(/[,₪\s]/g, '')));
  if (!Number.isFinite(v) || v < 10) return null;
  const s = v.toFixed(2);
  if (s.endsWith('.00')) return null;
  const [int, cents] = s.split('.');
  const groups = int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u0000').split('\u0000');
  const intRe = groups.join(',?');
  // an amount ending in 0 cents (x.50) is also written x.5
  const centsRe = cents.endsWith('0') ? cents[0] + '0?' : cents;
  return { kind: 'amount', re: new RegExp(`(?<![\\d.,])${intRe}\\.${centsRe}(?![\\d])`) };
}

export function loadPersonalTerms({ source = process.env.TEMPLATE_PRIVATE_SOURCE, extra, genericFrom, exclude = [] } = {}) {
  const terms = [];
  const seen = new Set();
  const generic = new Set();
  let genericText = '';
  if (genericFrom) {
    for (const f of ['config/starter-rules.csv', 'config/categories.json']) {
      const t = existsSync(join(genericFrom, f)) ? readFileSync(join(genericFrom, f), 'utf-8') : '';
      genericText += '\n' + t.toLowerCase();
    }
  }
  const isGeneric = (s) => generic.has(s.toLowerCase()) || (genericText && genericText.includes(s.toLowerCase()));
  function add(kind, value, { min = 3, checkGeneric = false } = {}) {
    if (value == null) return;
    const v = norm(value);
    if (v.length < min || isNumberLike(v) && !/^\d{4,}$/.test(v) || isDateLike(v)) return;
    if (checkGeneric && isGeneric(v)) return;
    const key = kind + '\u0000' + v.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push({ kind, value: v });
  }
  function addAmount(n) {
    const t = amountTerm(n);
    if (!t) return;
    const key = 'amount\u0000' + t.re.source;
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(t);
  }

  if (source) {
    source = resolve(source);
    const p = jsonSafe(join(source, 'profile.json'));
    const backup = newest(join(source, 'secrets', 'backups'), /^sheet-.*\.json$/i, 1).map(jsonSafe).find(Boolean);
    // vocabulary that is the system's, not the person's: category names, sheet tab names and column headers
    const cj = jsonSafe(join(source, 'config', 'categories.json'));
    for (const d of [].concat(p?.categories?.defs || [], cj?.categories || cj?.defs || [])) if (d && d.name) generic.add(norm(d.name).toLowerCase());
    for (const [tabName, tab] of Object.entries(backup?.tabs || {})) {
      generic.add(norm(tabName).toLowerCase());
      for (const h of (tab.values || [])[0] || []) generic.add(norm(h).toLowerCase());
    }
    const priv = new Set((p?.privateCategories || []).map((c) => norm(c).toLowerCase()));
    for (const c of priv) generic.delete(c);
    // profile.json
    if (p) {
      add('personal name', p.displayName, { min: 2 });
      for (const n of p.ownNames || []) add('personal name', n, { min: 2 });
      for (const pair of p.nameFixes || []) for (const n of [].concat(pair)) add('personal name', n, { min: 3 });
      for (const a of p.accounts || []) if (a && /^\d{4}$/.test(String(a.last4 || '')) && a.last4 !== '0000') add('card last4', a.last4, { min: 4 });
      for (const c of p.privateCategories || []) add('private category', c, { min: 4 });
      if (p.budgetNote) for (const s of String(p.budgetNote).split(/[.;!?\n,()]+/)) add('personal note', s, { min: 8 });
    }
    // secrets/sheets.json: spreadsheet ids and emails
    const sh = readSafe(join(source, 'secrets', 'sheets.json'));
    if (sh) {
      for (const m of sh.matchAll(/[A-Za-z0-9_-]{30,}/g)) add('spreadsheet id', m[0], { min: 30 });
      for (const m of sh.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) { add('email', m[0]); add('email local part', m[0].split('@')[0], { min: 4 }); }
    }
    // telegram chat id
    const chat = readSafe(join(source, 'secrets', 'telegram-chat.txt'));
    if (chat) for (const m of chat.matchAll(/-?\d{5,}/g)) add('telegram chat id', m[0].replace(/^-/, ''), { min: 5 });
    // Apps Script project ids
    for (const f of findFiles(source, '.clasp.json')) {
      const j = jsonSafe(f);
      if (j && j.scriptId) add('script id', j.scriptId, { min: 20 });
    }
    // the deployment id of the public page's API
    for (const f of [join(source, 'web', 'src', 'config.js'), join(source, 'web', 'dist', 'config.js')]) {
      const t = readSafe(f);
      if (t) for (const m of t.matchAll(/macros\/s\/([A-Za-z0-9_-]{20,})/g)) add('deployment id', m[1], { min: 20 });
    }
    // real transactions: merchant descriptions, memos, card numbers, distinctive amounts
    for (const f of newest(join(source, 'secrets', 'output'), /\.json$/i, 3)) {
      const arr = jsonSafe(f);
      if (!Array.isArray(arr)) continue;
      for (const t of arr) {
        if (!t || typeof t !== 'object') continue;
        add('merchant', t.description, { min: 5, checkGeneric: true });
        add('merchant', t.memo, { min: 5, checkGeneric: true });
        if (/^\d{4}$/.test(String(t.account || ''))) add('card last4', t.account, { min: 4 });
        addAmount(t.chargedAmount); addAmount(t.originalAmount);
      }
    }
    // the newest sheet backup: columns picked by their header, so no guessing at positions
    const TEXT_COL = /^(description|memo|comment|תיאור.*|בית עסק|הערה|שם|שם תצוגה|מוצר|פירוט|כותרת|נייר)$/i;
    const AMOUNT_COL = /^(amount|סכום.*|שווי.*|הוצאה|יתרה)$/i;
    for (const b of backup ? [backup] : []) {
      if (b.sheetId) add('spreadsheet id', b.sheetId, { min: 30 });
      for (const tab of Object.values(b.tabs || {})) {
        const rows = tab.values || [];
        const head = (rows[0] || []).map((h) => norm(h));
        head.forEach((h, c) => {
          if (TEXT_COL.test(h)) for (const r of rows.slice(1)) add('merchant', r[c], { min: 5, checkGeneric: true });
          if (AMOUNT_COL.test(h)) for (const r of rows.slice(1)) addAmount(r[c]);
        });
      }
    }
    // personal seed rows (no header row): every distinctive text cell and amount
    const seed = jsonSafe(join(source, 'secrets', 'seed-personal.json'));
    if (seed && typeof seed === 'object') {
      for (const rows of Object.values(seed)) for (const r of [].concat(rows)) for (const cell of [].concat(r)) {
        if (cell == null || cell === '') continue;
        if (/^-?[\d,]+\.\d+$/.test(String(cell))) addAmount(cell);
        else add('personal seed', cell, { min: 6, checkGeneric: true });
      }
    }
    // git identity of the source repo
    for (const k of ['user.name', 'user.email']) {
      let v = '';
      try { v = execFileSync('git', ['-C', source, 'config', k], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* no git */ }
      if (!v) continue;
      if (k === 'user.email') { add('email', v); add('email local part', v.split('@')[0], { min: 4 }); }
      else { add('personal name', v, { min: 3 }); for (const w of v.split(/\s+/)) add('personal name', w, { min: 4 }); }
    }
    // the Windows user name in the source path
    const u = /[\\/]Users[\\/]([^\\/]+)/i.exec(source);
    if (u && !/^(public|default|user)$/i.test(u[1])) add('windows user', u[1], { min: 3 });
  }

  if (extra) {
    const t = readSafe(resolve(extra));
    if (t == null) throw new Error('personal-terms: cannot read the extra terms file');
    for (const line of t.split(/\r?\n/)) { const s = line.trim(); if (s && !s.startsWith('#')) add('extra term', s, { min: 2 }); }
  }

  const out = terms.filter((t) => !exclude.includes(t.kind));
  const summary = {};
  for (const t of out) summary[t.kind] = (summary[t.kind] || 0) + 1;
  Object.defineProperty(out, 'summary', { value: summary, enumerable: false });
  return out;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** One pattern string for a literal term: case-insensitive by the caller's flag, flexible whitespace, word-bounded at
 * the start (Hebrew terms may carry the prefixes ו ה ב ל מ ש כ), and at the end when the term is short. */
export function termPattern(value) {
  const body = value.split(/\s+/).map(esc).join('\\s+');
  const first = value[0], last = value[value.length - 1];
  let pre = '';
  if (HEB.test(first)) pre = '(?<![\\u05D0-\\u05EA])[והבלמשכ]{0,3}';
  else if (/[A-Za-z0-9]/.test(first)) pre = '(?<![A-Za-z0-9])';
  let post = '';
  if (value.length < 6) {
    if (HEB.test(last)) post = '(?![\\u05D0-\\u05EA])';
    else if (/\d/.test(last)) post = '(?!\\d)';
  }
  if (/^\d+$/.test(value)) { pre = '(?<!\\d)'; post = '(?!\\d)'; }
  return pre + body + post;
}

/** Compile terms into one matcher per kind: [{ kind, re (global, case-insensitive) }]. */
export function compileTerms(terms) {
  const byKind = new Map();
  for (const t of terms) {
    const src = t.re ? t.re.source : termPattern(t.value);
    if (!byKind.has(t.kind)) byKind.set(t.kind, []);
    byKind.get(t.kind).push({ src, len: t.value ? t.value.length : 99 });
  }
  const out = [];
  for (const [kind, list] of byKind) {
    list.sort((a, b) => b.len - a.len);
    // chunk so no single regex is enormous
    for (let i = 0; i < list.length; i += 300) out.push({ kind, re: new RegExp(list.slice(i, i + 300).map((x) => x.src).join('|'), 'giu') });
  }
  return out;
}

/** Masked hint for output: never the value. Personal terms show only the first character and the length. */
export function mask(s, personal) {
  const v = String(s);
  return (personal ? v.slice(0, 1) : v.slice(0, 2)) + '…(' + v.length + ')';
}
