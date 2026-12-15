// Desktop playtest through the real UI. Run on the cluster via k3s-pt-desktop.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const OUT = 'out/playtest/desktop'; mkdirSync(OUT, { recursive: true });
function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); }
  try { return createRequire(import.meta.url)('playwright-core'); } catch {}
  return createRequire('/node_modules/')('playwright-core');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.md': 'text/plain' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE.ERR', m.text().slice(0, 200)); });
let n = 0;
const shot = async (tag) => { n++; const f = `${OUT}/${String(n).padStart(2, '0')}.png`; await page.screenshot({ path: f }).catch(() => {}); console.log(`[shot ${n}] ${tag}`); };
const buttons = () => page.getByRole('button').evaluateAll((els) => els.map((x) => x.getAttribute('aria-label') || x.textContent.trim())).catch(() => []);
const log = async (tag) => {
  const b = (await buttons()).filter((x) => !/^Row \d+ column \d+/.test(x));
  const txt = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300)).catch(() => '');
  const cells = (await buttons()).filter((x) => /^Row \d+ column/.test(x));
  console.log(`## ${tag} | occupied=${cells.filter((x) => /occupied/.test(x)).length}/${cells.length} | text="${txt}"\n   buttons: ${JSON.stringify(b).slice(0, 700)}`);
};
const press = async (name, t = 5000) => {
  const el = page.getByRole('button', { name }).first();
  try { await el.click({ timeout: t }); return true; } catch { return false; }
};
const key = async (k) => { await page.keyboard.down(k); await page.waitForTimeout(100); await page.keyboard.up(k); await page.waitForTimeout(500); };
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
await page.waitForTimeout(4000);
await shot('title'); await log('title');

// Daily + Journey peeks
for (const nm of [/^Daily/i, /^Journey/i]) {
  if (await press(nm, 3000)) { await page.waitForTimeout(2000); await shot(String(nm)); await log(String(nm)); await key('Escape'); await page.waitForTimeout(800); if (await press(/^Back$/i, 1500)) await page.waitForTimeout(800); await log('after back'); }
  else console.log('no button', String(nm));
}
await press(/^Practice$/); await page.waitForTimeout(1500); await shot('setup'); await log('setup');
for (const nm of [/^Hard$/i]) { if (await press(nm, 2000)) { await page.waitForTimeout(500); } }
await shot('setup-hard'); await log('setup-hard');
await press(/^Start$/); await page.waitForTimeout(3500); await shot('game'); await log('game');

// real drag attempt
{
  const w = 1440, h = 900, pf = { x: 246, w: w - 492 };
  await page.mouse.move(pf.x + pf.w * 0.233, h * 0.706); await page.mouse.down();
  for (let i = 1; i <= 10; i++) { await page.mouse.move(pf.x + pf.w * (0.233 + 0.267 * i / 10), h * (0.706 - 0.406 * i / 10)); await page.waitForTimeout(30); }
  await page.mouse.up(); await page.waitForTimeout(1200); await shot('drag'); await log('after drag');
}

const occ = async () => (await buttons()).filter((x) => /^Row \d+ column \d+, occupied/.test(x)).length;
const deadline = Date.now() + 8 * 60 * 1000;
let moves = 0, fails = 0;
const rows = [...Array(10).keys()].map((i) => i + 1);
// cell order: fill from the edges so lines complete
const order = []; for (const r of rows) for (const c of rows) order.push([r, c]);
order.sort((a, b) => (Math.abs(a[0] - 5.5) + Math.abs(a[1] - 5.5) < 0 ? 0 : (b[0] * 10 + b[1]) - (a[0] * 10 + a[1])) || 0);
order.reverse();
let hintUsed = false;
while (Date.now() < deadline && fails < 3) {
  const b = await buttons();
  const slots = b.filter((x) => /^Select .*slot \d$/.test(x));
  if (!slots.length) { const t = await page.evaluate(() => document.body.innerText.slice(0, 200)); console.log('no slots; screen:', t.replace(/\s+/g, ' '), JSON.stringify(b.filter((x) => !/^Row/.test(x))).slice(0, 400)); await shot('no-slots'); break; }
  const before = await occ();
  let placed = false;
  for (const s of slots) {
    await press(new RegExp('^' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), 2000); await page.waitForTimeout(250);
    const empties = (await buttons()).filter((x) => /^Row \d+ column \d+, empty/.test(x));
    // try a bounded number of candidate cells
    const cand = empties.map((x) => x.replace(/, empty.*/, ''));
    const pick = cand.sort((a, c) => { const f = (z) => { const m = z.match(/Row (\d+) column (\d+)/); return +m[1] * 10 + +m[2]; }; return (moves % 2 ? f(c) - f(a) : f(a) - f(c)); }).slice(0, 100);
    for (const nm of pick) {
      await press(new RegExp('^' + nm + ', empty'), 1500); await page.waitForTimeout(450);
      const after = await buttons();
      if (!after.some((x) => x === s) || (await occ()) !== before) { placed = true; break; }
    }
    if (placed) break;
  }
  moves++;
  if (!placed) { fails++; if (!hintUsed) { hintUsed = true; await key('KeyH'); await key('Enter'); } await shot('stuck'); await log('stuck'); continue; }
  fails = 0; await page.waitForTimeout(900);
  if (moves % 4 === 0 || moves < 4) { await shot('move ' + moves); await log('move ' + moves); }
}
await shot('final'); await log('final');
// outcome / pause menu
await key('Escape'); await page.waitForTimeout(800); await shot('pause'); await log('pause');
await close?.();
await browser.close().catch(() => {});
server.close();
