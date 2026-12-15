import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const { chromium } = createRequire(join(dir, 'package.json'))('playwright-core');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
console.log('# chrome on', gpu);
const out = 'out/playtest/phone'; mkdirSync(out, { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE-ERR', m.text().slice(0, 200)); });
const cdp = await ctx.newCDPSession(page);
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
let n = 0, acts = 0;
const shot = async (tag) => { n++; await page.screenshot({ path: `${out}/${String(n).padStart(2, '0')}.png` }).catch(() => {}); console.log(`# shot ${n} ${tag}`); };
const names = () => page.getByRole('button').evaluateAll((els) => els.map((x) => x.getAttribute('aria-label') || x.textContent.trim())).catch(() => []);
const status = () => page.evaluate(() => [...document.querySelectorAll('[aria-label],[role=status],[aria-live]')].map((e) => (e.getAttribute('aria-label') || '') + '|' + (e.textContent || '').trim()).filter((s) => /score|point|combo|line|move|round|over|best|goal|progress|lesson|step/i.test(s)).map((s) => s.slice(0, 120)).slice(0, 8)).catch(() => []);
const log = async (what) => {
  const b = await names();
  const nonCell = b.filter((x) => !/^Row \d+ column/.test(x));
  const occ = b.filter((x) => /occupied$/.test(x)).length;
  console.log(`[${what}] occupied=${occ} buttons=${JSON.stringify(nonCell)}\n   status=${JSON.stringify(await status())}`);
  if (++acts % 3 === 0) await shot(what);
};
const tap = async (loc, label) => {
  const el = loc.first();
  await el.waitFor({ timeout: 8000 });
  const b = await el.boundingBox();
  await touch('touchStart', b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(80); await touch('touchEnd');
  await page.waitForTimeout(700); await log(label);
};
const btn = (re) => page.getByRole('button', { name: re });
const has = async (re) => (await btn(re).count()) > 0;
const occCount = () => page.getByRole('button', { name: /occupied$/ }).count();

await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
await page.waitForTimeout(4000); await shot('title'); await log('title');

// Learn to Play
try {
  await tap(btn(/^Learn to Play$/), 'learn');
  await page.waitForTimeout(2500); await shot('learn-open');
  for (let i = 0; i < 6; i++) {
    const sel = btn(/^Select .*slot \d$/);
    if (!(await sel.count())) break;
    await tap(sel, 'learn-select');
    const cells = btn(/^Row \d+ column \d+, empty$/);
    const total = await cells.count(); const before = await occCount();
    for (let k = 0; k < total && k < 40; k++) {
      const c = cells.nth(k * 2 % total);
      const bb = await c.boundingBox().catch(() => null); if (!bb) continue;
      await touch('touchStart', bb.x + bb.width / 2, bb.y + bb.height / 2); await page.waitForTimeout(80); await touch('touchEnd'); await page.waitForTimeout(600);
      if ((await occCount()) > before) break;
    }
    await log('learn-place');
  }
} catch (e) { console.log('learn problem', e.message.split('\n')[0]); }
await shot('learn-end');
// back to title
for (const re of [/^Back$/, /^Main menu$/, /^Menu$/, /^Quit/, /^Exit/]) { if (await has(re)) { await tap(btn(re), 'back'); break; } }
if (!(await has(/^Practice$/))) { console.log('no Practice; buttons:', JSON.stringify(await names())); await page.reload(); await page.waitForTimeout(6000); }

// Practice
await tap(btn(/^Practice$/), 'practice'); await tap(btn(/^Start$/), 'start'); await page.waitForTimeout(2500); await shot('game');
let over = false;
for (let turn = 0; turn < 120 && !over; turn++) {
  const sel = btn(/^Select .*slot \d$/);
  if (!(await sel.count())) { await page.waitForTimeout(1200); if (!(await sel.count())) { console.log('no pieces; buttons', JSON.stringify(await names())); over = true; break; } }
  await tap(sel, 'select');
  const cells = btn(/^Row \d+ column \d+, empty$/);
  const total = await cells.count(); const before = await occCount(); let placed = false;
  // sweep the board in a stride pattern, retry on illegal placements
  const order = [...Array(total).keys()];
  for (const k of order) {
    const bb = await cells.nth(k).boundingBox().catch(() => null); if (!bb) continue;
    await touch('touchStart', bb.x + bb.width / 2, bb.y + bb.height / 2); await page.waitForTimeout(60); await touch('touchEnd'); await page.waitForTimeout(450);
    const now = await occCount();
    if (now !== before || (await sel.count()) === 0) { placed = true; break; }
  }
  await log('place' + (placed ? '' : '-FAIL'));
  if (!placed) { over = true; await shot('stuck'); }
  const b = (await names()).join('|');
  if (/Play again|Game over|Restart|Results|Retry/i.test(b)) { console.log('# END SCREEN'); await shot('end'); over = true; }
}
await page.waitForTimeout(1500); await shot('final'); await log('final');
console.log('try undo/hint/pause buttons present:', JSON.stringify((await names()).filter((x) => !/^Row/.test(x))));
await close(); server.close(); process.exit(0);
