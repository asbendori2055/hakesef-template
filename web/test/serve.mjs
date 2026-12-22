// Local test server for web/dist: adds the preview data and fake.js (Telegram + server stand-ins) to the response only.
// node web/test/serve.mjs   -> http://localhost:4174/   (PORT=… for another port)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), dist = join(here, '..', 'dist'), preview = join(here, '..', '..', 'dashboard', 'preview');
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2' };
createServer(async (req, res) => {
  try {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = p === '/' ? join(dist, 'index.html') : p === '/fake.js' ? join(here, 'fake.js') : p.startsWith('/preview/') ? normalize(join(preview, p.slice(9))) : normalize(join(dist, p));
    if (!(file.startsWith(dist) || file.startsWith(preview) || file === join(here, 'fake.js')) || !T[extname(file)]) return res.writeHead(404).end();
    let body = await readFile(file, extname(file) === '.woff2' ? null : 'utf8');
    if (p === '/') body = body.replace(/<script src="config\.js(\?v=\w+)?"><\/script>/, (t) => t + '\n<script src="preview/datasets.js"></script>\n<script src="preview/mock.js"></script>\n<script src="fake.js"></script>');
    res.writeHead(200, { 'content-type': T[extname(file)], 'cache-control': 'no-store' }).end(body);
  } catch (e) { res.writeHead(404).end(); }
}).listen(Number(process.env.PORT) || 4174, () => console.log('http://localhost:' + (Number(process.env.PORT) || 4174) + '/'));
