// Builds the static Telegram page (web/dist/) from dashboard/Index.html and web/src/.
// The dashboard itself is not copied by hand: its style and its two scripts are cut out of Index.html,
// so the page in Telegram and the old dashboard never drift apart.
//   node tools/build-web.mjs            write web/dist/
//   node tools/build-web.mjs --check    fail if web/dist/ is missing or out of date
//   node tools/build-web.mjs --public   the page for a PUBLIC repository (GitHub Pages): first takes the owner's own
//                                       merchants, funds, links and broker out of Index.html with the same fixes as the
//                                       template (tools/public-fixes.mjs). Always this before publishing; then scan-web.
//                                       (--public --check compares web/dist with a public build.)
//   --out <folder>                      write (or --check) there instead of web/dist/ (tests)
// web/dist/config.js comes from web/src/config.js (not in git) or, without it, config.example.js.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const P = (p) => new URL(p, root);
const check = process.argv.includes('--check');
const PUBLIC = process.argv.includes('--public');
const outArg = process.argv.indexOf('--out');
const DIST = outArg > 0 ? pathToFileURL(resolve(process.argv[outArg + 1]) + '/') : P('web/dist/');
const D = (f) => new URL(f, DIST);
const WHERE = outArg > 0 ? process.argv[outArg + 1] : 'web/dist';
let src = readFileSync(P('dashboard/Index.html'), 'utf-8');
if (PUBLIC) {
  // in the public template this module is not there, and not needed: its Index.html is already clean
  if (!existsSync(P('tools/public-fixes.mjs'))) { console.error('build-web: --public needs tools/public-fixes.mjs (not in the template, whose Index.html is already clean: build without --public)'); process.exit(1); }
  const { applyIndexFixes } = await import('./public-fixes.mjs');
  try { src = applyIndexFixes(src); } catch (e) { console.error('build-web: ' + e.message); process.exit(1); }
}

function cut(re, what) { const m = re.exec(src); if (!m) throw new Error('build-web: ' + what + ' not found in Index.html'); return m; }
const head = cut(/<head>([\s\S]*?)<\/head>/, 'head')[1];
const css = cut(/<style>([\s\S]*?)<\/style>/, 'style')[1];
const body = cut(/^<body>$([\s\S]*?)^<\/body>$/m, 'body')[1]; // whole lines only: a CSS comment mentions <body>
const scripts = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (scripts.length !== 2) throw new Error('build-web: expected 2 scripts in the body of Index.html, found ' + scripts.length);
const [introJs, appJs] = scripts.map((m) => m[1]);
// the markup between and around the scripts, without them
const markup = body.replace(scripts[0][0], '<!--INTRO-->').replace(scripts[1][0], '').trim();
// the Telegram page has its own entrance rule (web/src/intro.js): fail if the dashboard's starts it some other way
if (!/document\.documentElement\.className = 'intro'/.test(introJs)) throw new Error('build-web: the intro script of Index.html changed; update web/src/intro.js to match');
const libs = [...head.matchAll(/<link rel="preload" as="script" href="([^"]+)">/g)].map((m) => m[1]);
if (libs.length !== 2) throw new Error('build-web: expected the 2 library preloads (Chart.js, GSAP) in Index.html');
const fonts = cut(/<link rel="stylesheet" media="print" onload="this.media='all'" href="([^"]+)">/, 'fonts link')[1];
if (/\son[a-z]+=/i.test(markup) || /\son[a-z]+="/i.test(appJs.replace(/sc\.onload|\.onload|\.onerror/g, ''))) throw new Error('build-web: an inline event handler would break the CSP');

// Chart.js, GSAP and the fonts are served with the page (web/vendor, checked against web/vendor/SHA256SUMS).
// If Index.html moves to another version or font, the build stops: download the new files first.
const LOCAL_LIBS = {
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js': 'vendor/chart.umd.js',
  'https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js': 'vendor/gsap.min.js',
};
const GOOGLE_FONTS = 'https://fonts.googleapis.com/css2?family=Assistant:wght@400;500;600;700&display=swap';
for (const h of libs) if (!LOCAL_LIBS[h]) throw new Error('build-web: Index.html loads ' + h + ', which web/vendor does not have');
if (fonts !== GOOGLE_FONTS) throw new Error('build-web: the fonts link in Index.html changed; web/vendor/fonts.css no longer matches it');
const vendor = {};
for (const f of ['chart.umd.js', 'gsap.min.js', 'fonts.css', ...readdirSync(P('web/vendor/fonts/')).map((x) => 'fonts/' + x)]) vendor['vendor/' + f] = readFileSync(P('web/vendor/' + f));
const sums = readFileSync(P('web/vendor/SHA256SUMS'), 'utf-8').trim().split('\n').map((l) => l.trim().split(/\s+\*?/));
const { createHash } = await import('node:crypto');
for (const [h, f] of sums) if (createHash('sha256').update(vendor['vendor/' + f.replace(/^\*/, '')] || '').digest('hex') !== h) throw new Error('build-web: web/vendor/' + f + ' does not match SHA256SUMS');

// script-src has no 'unsafe-inline': every script is a file. style-src keeps it, for the style="" the dashboard writes.
const CSP = [
  "default-src 'none'",
  "script-src 'self' https://telegram.org",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src https://script.google.com https://script.googleusercontent.com",
  "base-uri 'none'", "form-action 'none'"
].join('; ');

const html = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#08090d">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>הכסף שלי</title>
<!-- GENERATED by tools/build-web.mjs${PUBLIC ? ' --public' : ''} from dashboard/Index.html. Do not edit here. -->
<link rel="stylesheet" href="vendor/fonts.css">
${libs.map((h) => `<link rel="preload" as="script" href="${LOCAL_LIBS[h]}">`).join('\n')}
<link rel="stylesheet" href="app.css">
<link rel="stylesheet" href="gate.css">
<script src="https://telegram.org/js/telegram-web-app.js"></script>
</head>
<body>
${markup.replace('<!--INTRO-->', '<script src="intro.js"></script>')}
<script src="config.js"></script>
<script src="strings.js"></script>
<script src="api.js"></script>
<script src="shell.js"></script>
<script src="tg.js"></script>
</body>
</html>
`;

const cfg = existsSync(P('web/src/config.js')) ? 'web/src/config.js' : 'web/src/config.example.js';
const out = {
  'index.html': html,
  'app.css': '/* GENERATED from dashboard/Index.html */\n' + css.trim() + '\n',
  'intro.js': readFileSync(P('web/src/intro.js'), 'utf-8'), // once a day in Telegram; see the check above
  'app.js': '/* GENERATED from dashboard/Index.html */\n' + appJs.trim() + '\n',
  'gate.css': readFileSync(P('web/src/gate.css'), 'utf-8'),
  'strings.js': readFileSync(P('web/src/strings.js'), 'utf-8'),
  'api.js': readFileSync(P('web/src/api.js'), 'utf-8'),
  'shell.js': readFileSync(P('web/src/shell.js'), 'utf-8'),
  'tg.js': readFileSync(P('web/src/tg.js'), 'utf-8'),
  'config.js': readFileSync(P(cfg), 'utf-8'),
};
// every file the page names carries a hash of its content (?v=...): Telegram's view keeps old files otherwise, even after closing Telegram.
// app.js is added by tg.js, which reads its hash from config.js (BUILD).
{
  const { createHash: ch } = await import('node:crypto');
  const h8 = (s) => ch('sha256').update(s).digest('hex').slice(0, 10);
  out['config.js'] = out['config.js'].trimEnd() + "\nwindow.HK_CONFIG.BUILD = '" + h8(out['app.js']) + "';\n";
  const all = { ...out, ...vendor };
  out['index.html'] = out['index.html'].replace(/(href|src)="(?!https?:)([^"?]+)"/g, (m, a, f) => all[f] != null ? a + '="' + f + '?v=' + h8(all[f]) + '"' : m);
}
if (check) {
  const all = { ...out, ...vendor };
  const stale = Object.entries(all).filter(([f, s]) => !existsSync(D(f)) || !readFileSync(D(f)).equals(Buffer.from(s))).map(([f]) => f);
  if (stale.length) { console.error(WHERE + ' is out of date: ' + stale.join(', ') + '. Run: node tools/build-web.mjs' + (PUBLIC ? ' --public' : '')); process.exit(1); }
  console.log(WHERE + ' is up to date' + (PUBLIC ? ' (public build)' : ''));
} else {
  mkdirSync(D('vendor/fonts/'), { recursive: true });
  for (const [f, s] of Object.entries({ ...out, ...vendor })) writeFileSync(D(f), s);
  console.log(WHERE + ': ' + (Object.keys(out).length + Object.keys(vendor).length) + ' files (config from ' + cfg + ')' + (PUBLIC ? ', public build: ' + (await import('./public-fixes.mjs')).INDEX_FIXES.length + ' fixes applied' : ''));
}
