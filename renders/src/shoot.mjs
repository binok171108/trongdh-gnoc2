import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { extname, join, normalize } from 'path';

const ROOT = process.cwd();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };

const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const file = join(ROOT, normalize(p));
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch (e) { res.writeHead(404); res.end('404'); }
});
await new Promise(r => server.listen(8899, r));

const views = process.argv.slice(2);
const list = views.length ? views : ['hero'];

const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--enable-webgl', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
page.on('console', m => console.log('[page]', m.type(), m.text()));
page.setDefaultTimeout(600000);
await page.goto('http://127.0.0.1:8899/index.html', { waitUntil: 'commit', timeout: 120000 });

try {
  await page.waitForFunction('window.__ready === true || window.__err', { timeout: 480000 });
} catch (e) {
  console.log('TIMEOUT', await page.evaluate('window.__err || "no error recorded"'));
}
const err = await page.evaluate('window.__err || null');
if (err) { console.log('ERROR:', err); await browser.close(); server.close(); process.exit(1); }

for (const v of list) {
  await page.evaluate(name => window.setView(name), v);
  await page.waitForTimeout(400);
  await page.evaluate(name => window.setView(name), v);
  await page.screenshot({ path: `out_${v}.png` });
  console.log('shot', v);
}

await browser.close();
server.close();
