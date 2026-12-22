// Scan web/dist before it is copied to a public GitHub Pages repository. Everything there is readable by anyone.
//   node tools/build-web.mjs --public && node tools/safety/scan-web.mjs     the publish routine (see tools/safety/README.md)
//   node tools/safety/scan-web.mjs [--dist <folder>] [--source <private install>]
// Exit 1 on any finding; prints file:line and the kind, never the matched value.
// Checks: secrets (bot tokens, private keys, Google API keys), personal details of the people behind this code
// (loaded at runtime from the private install by personal-terms.mjs: names, card digits, ids, real merchants and amounts;
// nothing personal is written in this file), contact and identity numbers, card-like numbers (Luhn), test leftovers, and the page's
// own setup (API_URL set to an Apps Script /exec address, the CSP present, no inline scripts).
// --source: the private install whose details are looked for. Default: env TEMPLATE_PRIVATE_SOURCE, else the main checkout of
//   this repository (also when this runs in a git worktree, which has no profile.json or secrets/ of its own).
// Hits on generic words that also appear in the owner's data are dropped by the same reviewed list the template uses
// (REVIEWED in tools/public-fixes.mjs; in the template, where that file is not, by nothing extra).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadPersonalTerms, compileTerms } from './personal-terms.mjs';

const argv = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = arg('--dist') ? pathToFileURL(resolve(arg('--dist')) + '/') : new URL('../../web/dist/', import.meta.url);
if (!existsSync(dist)) { console.error('web/dist is missing. Run: node tools/build-web.mjs --public'); process.exit(1); }

function mainCheckout() {
  try { return dirname(resolve(root, execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim())); }
  catch { return root; }
}
const source = resolve(arg('--source') || process.env.TEMPLATE_PRIVATE_SOURCE || mainCheckout());

// personal details that must never reach the public page, read from the private install (its profile.json, secrets/, git
// identity), so on each owner's machine it checks that owner's details. Optional extra terms: env SCAN_EXTRA_TERMS
// (a file, one term per line). The page's own deployment id is left out: web/dist/config.js must carry it.
// Generic words: those in this repository's starter files (config/), as for the template.
const terms = loadPersonalTerms({ source, extra: process.env.SCAN_EXTRA_TERMS, genericFrom: root, exclude: ['deployment id'] });
const DENY = compileTerms(terms); // global, case-insensitive: each match is checked against the reviewed list
let REVIEWED = [];
if (existsSync(new URL('../public-fixes.mjs', import.meta.url))) ({ REVIEWED } = await import('../public-fixes.mjs'));
// only entries for any file apply here (the template's path entries name files the page does not have)
const reviewed = new Set(REVIEWED.filter((a) => a.value != null && !a.path).map((a) => a.kind + '\u0000' + String(a.value).toLowerCase()));
const isReviewed = (kind, value) => reviewed.has(kind + '\u0000' + value.toLowerCase());

const RULES = [
  ['telegram bot token', /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/],
  ['private key', /BEGIN [A-Z ]*PRIVATE KEY/],
  ['google api key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['service account', /"type"\s*:\s*"service_account"|iam\.gserviceaccount\.com/],
  ['email address', /\b[A-Za-z0-9._%+-]+@(?!example\.)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
  ['israeli phone', /(?<![\d.])(?:\+972-?|0)5\d-?\d{3}-?\d{4}(?!\d)/],
  ['spreadsheet id', /docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}/],
  ['test leftover', /localhost|127\.0\.0\.1|fake\.js|__FAKE__|__PREVIEW_|preview\/mock/],
];
function luhn(d) { let s = 0, alt = false; for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; } return s % 10 === 0; }

const found = [];
let reviewedHits = 0;
const files = readdirSync(dist).filter((f) => /\.(html|js|css|json|txt|md)$/i.test(f));
for (const f of files) {
  const lines = readFileSync(new URL(f, dist), 'utf-8').split('\n');
  lines.forEach((line, i) => {
    for (const [kind, re] of RULES) if (re.test(line)) found.push(`${f}:${i + 1}  ${kind}`);
    for (const { kind, re } of DENY) {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) { if (isReviewed(kind, m[0])) reviewedHits++; else found.push(`${f}:${i + 1}  ${kind}`); }
    }
    for (const m of line.matchAll(/(?<![\d.])\d(?:[ -]?\d){12,18}(?![\d.])/g)) { const d = m[0].replace(/\D/g, ''); if (luhn(d)) found.push(`${f}:${i + 1}  card-like number`); }
  });
}

// the page's own setup
const cfg = existsSync(new URL('config.js', dist)) ? readFileSync(new URL('config.js', dist), 'utf-8') : '';
const url = (/API_URL:\s*'([^']*)'/.exec(cfg) || [])[1] || '';
if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/.test(url)) found.push('config.js  API_URL is not an Apps Script /exec address (copy web/src/config.example.js to web/src/config.js and fill it in)');
if (!/PAGE_VER:\s*\d+/.test(cfg)) found.push('config.js  PAGE_VER missing');
const html = existsSync(new URL('index.html', dist)) ? readFileSync(new URL('index.html', dist), 'utf-8') : '';
if (!html.includes('http-equiv="Content-Security-Policy"')) found.push('index.html  CSP missing');
if (/<script>(?!<\/script>)/.test(html) || /\son[a-z]+="/i.test(html)) found.push('index.html  inline script or handler (the CSP will block it)');

const summary = Object.entries(terms.summary).map(([k, n]) => `${k} ${n}`).join(', ');
console.error('scan-web: personal terms loaded: ' + (summary || 'none'));
if (!existsSync(resolve(source, 'profile.json'))) console.error('scan-web: WARNING: no profile.json at the source (' + source + '): the owner\'s details are NOT checked. Pass --source <private install>');
if (reviewedHits) console.error('scan-web: ' + reviewedHits + ' hit(s) on reviewed generic words (REVIEWED in tools/public-fixes.mjs)');
if (found.length) {
  console.error('scan-web: ' + found.length + ' finding(s). Do not publish web/dist until each is fixed:\n  ' + [...new Set(found)].join('\n  '));
  if (REVIEWED.length && !/--public/.test(html)) console.error('scan-web: this web/dist was not built with --public. Build it with: node tools/build-web.mjs --public');
  process.exit(1);
}
console.log('scan-web: ' + files.length + ' files clean');
