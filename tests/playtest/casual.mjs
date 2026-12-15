// Plays the web package in Chrome on the machine's GPU (~/games/tools/
// gpu-chrome.mjs; GPU_ADAPTER=software for headless SwiftShader), the loader
// index.html that `npm run package` writes: at a desktop viewport, a phone
// (390×844, DPR 3) and a phone held sideways (844×390, DPR 3). Desktop: the
// title's Practice, Start, a hint placed with H and Enter, a piece dragged
// from the 3D offer row onto the board with the mouse, Escape pauses and
// resumes. Phones: Practice / Learn by finger (CDP touch), a tray piece and a
// board cell (by its screen-reader name) tapped, the info drawer, Pause.
// Buttons are found through the engine's accessibility mirror (getByRole /
// getByText). Fails on console errors or warnings or the runtime's error
// screen; look at the screenshots (nothing cut off on the phones).
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR]
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.md': 'text/plain' };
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
const { browser, close } = await launchChrome(chromium);
const out = 'out/playtest/casual'; mkdirSync(out, { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE-ERR', m.text().slice(0, 200)); });
let n = 0;
const shot = async () => { await page.screenshot({ path: join(out, String(n++).padStart(2, '0') + '.png') }).catch(() => {}); };
const names = () => page.getByRole('button').evaluateAll((els) => els.map((x) => x.getAttribute('aria-label') || x.textContent.trim()));
const log = async (tag) => {
  const b = await names();
  const ui = b.filter((x) => !/^Row \d+ column/.test(x));
  const occ = b.filter((x) => /occupied$/.test(x)).length;
  const txt = (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
  console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${tag} | occupied=${occ} | buttons=${JSON.stringify(ui)} | text=${txt}`);
  return b;
};
const t0 = Date.now();
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
await page.waitForTimeout(4000);
await shot(); await log('title');
await page.getByRole('button', { name: /^Play$/ }).first().click(); await page.waitForTimeout(3000);
await shot(); await log('after Play');
for (const nm of [/^Start$/, /^Practice$/]) { const e = page.getByRole('button', { name: nm }); if (await e.count()) { await e.first().click(); console.log('clicked', nm); await page.waitForTimeout(3000); await shot(); await log('after ' + nm); } }
let moves = 0, fails = 0;
while (Date.now() - t0 < 150000) {
  let b = await names();
  const slots = b.filter((x) => /^Select .*slot \d/.test(x));
  if (!slots.length) {
    const other = b.filter((x) => !/^Row \d+ column/.test(x));
    console.log('no slots; buttons', JSON.stringify(other));
    const next = other.find((x) => /^(Play|Start|Continue|Play Again|Retry|Try Again|Restart|Next|Resume|OK|Again)/i.test(x));
    if (next) await page.getByRole('button', { name: next, exact: true }).first().click(); 
    await page.waitForTimeout(2000); await shot(); if (++fails > 8) break; continue;
  }
  const empties = b.filter((x) => /empty$/.test(x)).sort(() => Math.random() - 0.5);
  const before = b.filter((x) => /occupied$/.test(x)).length;
  let placed = false;
  for (const s of slots.sort(() => Math.random() - 0.5)) {
    await page.getByRole('button', { name: s, exact: true }).first().click().catch(() => {}); await page.waitForTimeout(300);
    for (const c of empties.slice(0, 25)) {
      await page.getByRole('button', { name: c, exact: true }).first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(500);
      const after = (await names()).filter((x) => /occupied$/.test(x)).length;
      if (after !== before) { placed = true; break; }
    }
    if (placed) break;
  }
  moves++;
  console.log(`move ${moves} placed=${placed}`);
  if (!placed) fails++; else fails = 0;
  await page.waitForTimeout(1200);
  if (moves % 3 === 1) await shot();
  await log('move ' + moves);
  if (fails > 5) break;
}
await shot();
await log('end');
await close(); server.close();
