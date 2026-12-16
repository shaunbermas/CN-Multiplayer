// Which objects make the draw calls of one frame, per stage and tier, with 30 players (diagnostic for test:perf).
// Usage: STAGES=01 TIERS=low SKIP_BUILD=1 NODE_PATH=$(npm root -g) npx tsx tests/e2e/draw-breakdown.mjs
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { root, sleep, startWorker } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PERF_PORT ?? 8796);
const ALL = { '01': 'STAGE_01_RED_LIGHT', '02': 'STAGE_02_AGAWAN_BASE', '03': 'STAGE_03_CHRISTMAS_RUSH' };
const stages = (process.env.STAGES ?? '01').split(',');
const tiers = (process.env.TIERS ?? 'high,low').split(',');
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const worker = startWorker(PORT);
let browser;
const waitFor = async (page, fn, ms = 90_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return; await sleep(300); } throw new Error('timeout'); };
try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const s of stages) for (const tier of tiers) {
    const page = await (await browser.newContext({ viewport: { width: 800, height: 450 } })).newPage();
    await page.goto(`http://127.0.0.1:${PORT}/?name=Perf&autojoin=1&room=dbg${s}${tier}${Date.now() % 1e5}&quality=${tier}&teams=1&startStage=${ALL[s]}&testSeed=7&testRound=90&testBriefing=1`);
    await waitFor(page, () => !!document.querySelector('[data-testid=add-bots]'));
    for (let i = 0; i < 12 && (await page.evaluate(() => window.__cn.players().length)) < 30; i++) { await page.evaluate(() => document.querySelector('[data-testid=add-bots]')?.click()); await sleep(400); }
    await page.evaluate(() => document.querySelector('[data-testid=start]')?.click());
    await waitFor(page, () => window.__cn.round().phase === 'active', 120_000);
    await sleep(5000);
    const out = await page.evaluate(() => new Promise((res) => {
      const { gl } = window.__cnThree; const orig = gl.renderBufferDirect.bind(gl); const counts = {}; let on = false;
      gl.renderBufferDirect = (cam, scene, geo, mat, obj, group) => {
        if (on) { let n = obj; const path = []; while (n && path.length < 3) { if (n.name) path.push(n.name); n = n.parent; } const k = `${path.join(' < ') || obj.type}`; counts[k] = (counts[k] ?? 0) + 1; }
        return orig(cam, scene, geo, mat, obj, group);
      };
      requestAnimationFrame(() => { on = true; requestAnimationFrame(() => { on = false; gl.renderBufferDirect = orig; res({ total: Object.values(counts).reduce((a, b) => a + b, 0), top: Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 45) }); }); });
    }));
    console.log(`\n== ${s} ${tier}: ${out.total} renderBufferDirect calls`);
    for (const [k, v] of out.top) console.log(String(v).padStart(4), k);
    await page.close();
  }
} finally { await browser?.close(); worker.stop(); }
