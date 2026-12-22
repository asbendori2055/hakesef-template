// Local preview server for the dashboard. No dependencies: `node dashboard/preview/serve.mjs`
// Serves ../Index.html exactly as it is on disk, adding one <script> tag (the google.script.run mock)
// to the response only. Index.html itself is never modified.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dashboard = join(here, '..');
const port = Number(process.env.PORT) || 4173;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.md': 'text/plain; charset=utf-8' };

// PREVIEW_PROFILE=<a profile.json>: its "display" (the owner's own display names, links and fees) goes into the demo data's me,
// so the preview shows her names. Read on each request, in memory only; nothing is written.
async function display() {
  if (!process.env.PREVIEW_PROFILE) return '';
  const d = JSON.parse(await readFile(process.env.PREVIEW_PROFILE, 'utf8')).display;
  return d ? '<script>window.PREVIEW_DISPLAY = ' + JSON.stringify(d).replace(/</g, '\\u003c') + ';</script>\n' : '';
}
async function page(file) {
  const html = await readFile(join(dashboard, file), 'utf8');
  const tag = (await display()) + '<script src="/preview/datasets.js"></script>\n<script src="/preview/mock.js"></script>'; // ?data=empty|sparse|full
  // before the first script, so the mock exists when the page asks for data
  return html.includes('<head>') ? html.replace('<head>', '<head>\n' + tag) : tag + html;
}

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let body, type;
    if (path === '/' || path === '/index.html') { body = await page('Index.html'); type = TYPES['.html']; }
    else if (path === '/before') { body = await page('backup/Index.before-redesign.html'); type = TYPES['.html']; }
    else {
      const file = normalize(join(dashboard, path));
      const allowed = file.startsWith(here) || /^[\\/]icon-\d+\.png$/.test(path);
      if (!allowed || !TYPES[extname(file)]) { res.writeHead(404).end('not found'); return; }
      body = await readFile(file); type = TYPES[extname(file)];
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 500).end(String(e.message));
  }
}).listen(port, '127.0.0.1', () => console.log(`Dashboard preview (mock data): http://localhost:${port}/`));
