// Scan a whole folder before it becomes (or is pushed to) a PUBLIC repository. Everything in it is readable by anyone.
//   node tools/safety/scan-folder.mjs <folder> [--source <private install>] [--extra <terms file>] [--allow <reviewed.json>] [--generic-from <folder>]
// --generic-from: the folder whose starter files (config/) hold the generic words; default the scanned folder. For a folder
//   without config/ (a built web/dist), point it at the repository.
// --allow: findings a person has looked at and judged harmless (generic words that also happen to be in the private data,
//   test vectors, published hashes): a JSON array of { kind, value, path? } (value case-insensitive; path = a file, or a
//   folder ending in "/"; no path = any file). Keep that file OUT of the public folder: it names what matched.
// Exit 1 on any finding (prints `file:line  kind  hint`, the hint masked, never the value); exit 0 with
// `scan-folder: N files clean` otherwise.
// Two kinds of checks:
//  1. Generic secrets and identifiers, always (see RULES below).
//  2. Personal terms of one private install (--source, else env TEMPLATE_PRIVATE_SOURCE): names, card digits,
//     sheet / script / deployment ids, the chat id, real merchants and amounts. Loaded in memory by
//     personal-terms.mjs; never written anywhere. Matched case-insensitively, Hebrew ones also with a prefix.
// Text files are scanned line by line (UTF-8, or UTF-16 when it has a BOM); file and folder names are scanned too;
// binaries (images, fonts, anything with NUL bytes) are searched for the personal terms and the strong secret
// patterns as ASCII / UTF-8 and UTF-16 strings.
// High-entropy allowlist (by path, relative to the folder): files whose only long random strings are published
// checksums or pinned integrity hashes. Everything else in them is still scanned.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPersonalTerms, compileTerms, mask } from './personal-terms.mjs';

export const ENTROPY_ALLOW = [
  'web/vendor/SHA256SUMS',   // sha256 of each vendored file, checked by the build
  'install/pins.json',       // pinned versions with their sha256 / integrity hashes
];
// Public values that belong to vendored code (author contact in a license header). Exact value, by path.
export const VALUE_ALLOW = [
  { path: 'web/vendor/gsap.min.js', kind: 'email address', value: 'jack' + '@greensock.com' },
];
const pathIs = (rel, p) => rel === p || rel.endsWith('/' + p) || p.endsWith('/' + rel);
const TEXT_EXT = new Set(['.md', '.json', '.js', '.mjs', '.cjs', '.gs', '.html', '.htm', '.css', '.csv', '.tsv', '.txt', '.ps1', '.psm1', '.py', '.patch', '.diff', '.jsonc', '.webmanifest', '.yml', '.yaml', '.xml', '.svg', '.sh', '.bat', '.cmd', '.ini', '.toml', '.env', '.example', '.gitignore', '.gitattributes', '.editorconfig', '.ts', '.map', '.log', '']);
const SKIP_DIRS = new Set(['.git', 'node_modules']);

function luhn(d) { let s = 0, alt = false; for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; } return s % 10 === 0; }
function entropy(s) { const f = {}; for (const c of s) f[c] = (f[c] || 0) + 1; let h = 0; for (const k in f) { const p = f[k] / s.length; h -= p * Math.log2(p); } return h; }

const PLACEHOLDER_USER = /^(<[^>]*>?|%[A-Za-z_]+%?|\$\{?[A-Za-z_:]+\}?|\{[^}]*\}?|you|your[-_ ]?name|yourname|user|username|name|me|public|default|all users|default user|xxx+|\.\.\.|…|\*)$/i;

/** [kind, regex, strong]. strong = also searched in binaries. Each regex is global; a finding reports the matched text masked. */
const RULES = [
  ['telegram bot token', /(?<!\d)\d{8,10}:AA[A-Za-z0-9_-]{30,}/g, true],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----|BEGIN [A-Z ]*PRIVATE KEY/g, true],
  ['google api key', /\bAIza[0-9A-Za-z_-]{35}\b/g, true],
  ['service account', /"type"\s*:\s*"service_account"|[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com/g, true],
  ['oauth client secret', /\bGOCSPX-[A-Za-z0-9_-]{20,}/g, true],
  ['google oauth token', /\bya29\.[A-Za-z0-9_-]{20,}|\b1\/\/0[A-Za-z0-9_-]{30,}/g, true],
  ['email address', /\b[A-Za-z0-9._%+-]+@(?!(?:example\.|[a-z0-9-]*\.example\b|users\.noreply\.github\.com))[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, false],
  ['israeli phone', /(?<![\d.])(?:\+972[- ]?|0)5\d-?\d{3}-?\d{4}(?!\d)/g, false],
  ['spreadsheet url', /docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}/g, true],
  ['google file id', /(?<![A-Za-z0-9_-])1[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, false],
  ['apps script deployment', /script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}/g, true],
  ['apps script id', /"scriptId"\s*:\s*"[A-Za-z0-9_-]{20,}"/g, true],
  ['telegram chat id', /chat_?id["'`]?\s*[:=]\s*["'`]?-?\d{6,}|chat[^\n\d]{0,20}?-?\d{9,}|-?\d{9,}[^\n\d]{0,20}?chat/gi, false],
  ['gcp project id', /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d{6}-(?:\d{5}|[a-z0-9]{5,6})\b/g, false],
  ['user folder path', /(?:\b[A-Za-z]:|(?<![A-Za-z])\/[a-z])(?:\\\\|\\|\/)+Users(?:\\\\|\\|\/)+([^\\/\s"'`<>|:*?]+)/gi, false],
  ['env secret', /^\s*(?:export\s+|set\s+|\$env:)?[A-Za-z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD|PASSWD|PWD|API_?KEY)[A-Za-z0-9_]*\s*=\s*["']?(?!["']|\s*$|<|\$|%|\{|your|xxx|change|placeholder|example|none|null|false|true|0\b)[^\s"']{4,}/gm, false],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, true],
];

/** Long random-looking strings: hex 32+ or base64-ish 32+ with mixed classes and high entropy. */
function entropyFindings(line) {
  const out = [];
  for (const m of line.matchAll(/(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_=-]{32,}(?![A-Za-z0-9+/_-])/g)) {
    const s = m[0].replace(/=+$/, '');
    if (s.length < 32) continue;
    if (/^[0-9a-f]+$/i.test(s)) { if (entropy(s) >= 3.0) out.push(s); continue; }
    if (/^[A-Za-z_-]+$/.test(s) || /^[a-z0-9_-]+$/.test(s) || /^[A-Z0-9_-]+$/.test(s)) continue; // identifiers, slugs, CONSTANTS
    if (!/\d/.test(s) || !/[a-z]/.test(s) || !/[A-Z]/.test(s)) continue;
    if (/(?:abcdef|ABCDEF|0123456789)/.test(s)) continue; // alphabets
    if (/^[A-Za-z0-9]+(?:[-_/][A-Za-z0-9]+){3,}$/.test(s) && !/[A-Za-z]{0,3}\d[A-Za-z]{0,3}\d/.test(s)) continue; // paths / kebab names
    if (entropy(s) >= 4.3) out.push(s);
  }
  return out;
}

function cardFindings(line) {
  const out = [];
  for (const m of line.matchAll(/(?<![\d.])\d(?:[ -]?\d){12,18}(?![\d.])/g)) { const d = m[0].replace(/\D/g, ''); if (luhn(d) && !/^(\d)\1+$/.test(d)) out.push(m[0]); }
  return out;
}

function walk(root, dir = root, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue; // .git is a file in a worktree
    if (e.isDirectory()) walk(root, join(dir, e.name), out);
    else if (e.isFile()) out.push(join(dir, e.name));
  }
  return out;
}

function isBinary(buf, ext) {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) return false; // UTF-16 with BOM
  if (!TEXT_EXT.has(ext)) return true;
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}
function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) { const b = Buffer.from(buf.subarray(2)); b.swap16(); return b.toString('utf16le'); }
  return buf.toString('utf-8').replace(/^﻿/, '');
}

/**
 * Scan a folder. Returns { files, findings: [{ file, line, kind, hint }] }.
 * opts: { source, extra, terms, allow, genericFrom } (terms: a ready array from loadPersonalTerms, else loaded here).
 */
export function scanFolder(folder, opts = {}) {
  const root = resolve(folder);
  const terms = opts.terms || loadPersonalTerms({ source: opts.source, extra: opts.extra, genericFrom: opts.genericFrom ? resolve(opts.genericFrom) : root });
  const matchers = compileTerms(terms);
  const findings = [];
  const allowList = (opts.allow || []).map((a) => ({ ...a, value: a.value == null ? null : String(a.value).toLowerCase() }));
  const isAllowed = (file, kind, val) => allowList.some((a) => a.kind === kind && (a.value == null || a.value === String(val).toLowerCase())
    && (!a.path || file === a.path || (a.path.endsWith('/') && file.startsWith(a.path))));
  let allowedCount = 0;
  const add = (file, line, kind, val, personal) => { if (isAllowed(file, kind, val)) { allowedCount++; return; } findings.push({ file, line, kind, hint: mask(val, personal) }); };
  const personalIn = (text, file, line) => {
    // percent-encoded text (URLs, Telegram initData) is searched decoded as well
    if (/%[0-9A-Fa-f]{2}/.test(text)) { try { const d = decodeURIComponent(text.replace(/\+/g, ' ')); if (d !== text) text = text + '\n' + d; } catch { /* malformed */ } }
    for (const { kind, re } of matchers) { re.lastIndex = 0; for (const m of text.matchAll(re)) add(file, line, kind, m[0], true); }
  };
  const files = walk(root);
  for (const abs of files) {
    const rel = relative(root, abs).split(sep).join('/');
    // the name itself
    personalIn(rel, rel, 'name');
    for (const [kind, re] of RULES) { if (kind === 'user folder path' || kind === 'telegram chat id' || kind === 'gcp project id') continue; re.lastIndex = 0; for (const m of rel.matchAll(re)) add(rel, 'name', kind, m[0], false); }

    const buf = readFileSync(abs);
    const ext = extname(abs).toLowerCase();
    if (isBinary(buf, ext)) {
      const views = [buf.toString('latin1'), buf.toString('utf-8'), buf.toString('utf16le'), buf.subarray(1).toString('utf16le')];
      const swapped = Buffer.from(buf.subarray(0, buf.length - (buf.length % 2))); swapped.swap16(); views.push(swapped.toString('utf16le'));
      const seen = new Set();
      for (const v of views) {
        for (const { kind, re } of matchers) { re.lastIndex = 0; for (const m of v.matchAll(re)) { const k = kind + m[0].toLowerCase(); if (!seen.has(k)) { seen.add(k); add(rel, 'bin', kind, m[0], true); } } }
        for (const [kind, re, strong] of RULES) { if (!strong) continue; re.lastIndex = 0; for (const m of v.matchAll(re)) { const k = kind + m[0]; if (!seen.has(k)) { seen.add(k); add(rel, 'bin', kind, m[0], false); } } }
      }
      continue;
    }
    const text = decodeText(buf);
    const allowEntropy = ENTROPY_ALLOW.some((p) => pathIs(rel, p));
    const allowed = VALUE_ALLOW.filter((a) => pathIs(rel, a.path));
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      const ln = i + 1;
      personalIn(line, rel, ln);
      for (const [kind, re] of RULES) {
        re.lastIndex = 0;
        for (const m of line.matchAll(re)) {
          if (kind === 'user folder path' && PLACEHOLDER_USER.test(m[1])) continue;
          if (allowed.some((a) => a.kind === kind && a.value === m[0])) continue;
          if (kind === 'israeli phone' && /1234567|0000000|1111111|9999999/.test(m[0].replace(/\D/g, ''))) continue; // placeholder
          add(rel, ln, kind, m[0], false);
        }
      }
      for (const c of cardFindings(line)) add(rel, ln, 'card-like number', c, false);
      if (!allowEntropy) for (const s of entropyFindings(line)) add(rel, ln, 'high-entropy string', s, false);
    });
  }
  return { files: files.length, findings, terms, allowed: allowedCount };
}

function main() {
  const args = process.argv.slice(2);
  let folder, source, extra, allowFile, genericFrom;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--source') source = args[++i];
    else if (args[i] === '--extra') extra = args[++i];
    else if (args[i] === '--allow') allowFile = args[++i];
    else if (args[i] === '--generic-from') genericFrom = args[++i];
    else if (!folder) folder = args[i];
  }
  if (!folder || !existsSync(folder) || !statSync(folder).isDirectory()) {
    console.error('usage: node tools/safety/scan-folder.mjs <folder> [--source <private install>] [--extra <terms file>]');
    process.exit(2);
  }
  const allow = allowFile ? JSON.parse(readFileSync(allowFile, 'utf-8')) : [];
  const { files, findings, terms, allowed } = scanFolder(folder, { source, extra, allow, genericFrom });
  if (allowFile) console.error('scan-folder: ' + allowed + ' hit(s) matched the reviewed allow list (' + allow.length + ' entries)');
  const summary = Object.entries(terms.summary).map(([k, n]) => `${k} ${n}`).join(', ') || 'none (no --source / TEMPLATE_PRIVATE_SOURCE)';
  console.error('scan-folder: personal terms loaded: ' + summary);
  if (findings.length) {
    const lines = [...new Set(findings.map((f) => `${f.file}:${f.line}  ${f.kind}  ${f.hint}`))];
    console.error('scan-folder: ' + lines.length + ' finding(s). Do not publish until each is fixed:\n  ' + lines.join('\n  '));
    process.exit(1);
  }
  console.log('scan-folder: ' + files + ' files clean');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
