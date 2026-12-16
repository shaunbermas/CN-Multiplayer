// HUD review pictures for every stage: the lobby and a moment of play, 30 players, at the mockup size (1672 x 941).
// Usage: SKIP_BUILD=1 NODE_PATH=$(npm root -g) npx tsx tests/e2e/hud-shots.mjs [outDir] (STAGES=01,02,03 QUALITY=high)
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { root, sleep, startWorker } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.SHOTS_PORT ?? 8793);
const out = process.argv[2] ?? `${root}tests/reports/screenshots/hud`;
const ALL = { '01': 'STAGE_01_RED_LIGHT', '02': 'STAGE_02_AGAWAN_BASE', '03': 'STAGE_03_CHRISTMAS_RUSH' };
const stages = (process.env.STAGES ?? '01,02,03').split(',');
const quality = process.env.QUALITY ?? 'high';
const playS = Number(process.env.PLAY_S ?? 6);
mkdirSync(out, { recursive: true });
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const worker = startWorker(PORT);
let browser;
const waitFor = async (page, fn, ms = 120_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return; await sleep(250); } throw new Error('timeout'); };
try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const s of stages) {
    const page = await (await browser.newContext({ viewport: { width: 1672, height: 941 } })).newPage();
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?name=Shaun&autojoin=1&room=hud${s}${Date.now() % 1e5}&quality=${quality}&teams=1&startStage=${ALL[s]}&testSeed=7&testRound=120&testBriefing=3`);
    await waitFor(page, () => !!document.querySelector('[data-testid=add-bots]'));
    for (let i = 0; i < 12 && (await page.evaluate(() => window.__cn.players().length)) < 30; i++) { await page.evaluate(() => document.querySelector('[data-testid=add-bots]')?.click()); await sleep(400); }
    await waitFor(page, () => !document.querySelector('[data-testid=loading]'));
    await sleep(2500);
    await page.screenshot({ path: `${out}/${s}-lobby.png` });
    await page.evaluate(() => document.querySelector('[data-testid=start]')?.click());
    await waitFor(page, () => window.__cn.round().phase === 'briefing');
    await sleep(600);
    await page.screenshot({ path: `${out}/${s}-briefing.png` });
    await waitFor(page, () => window.__cn.round().phase === 'active');
    await page.keyboard.down('KeyW');
    await sleep(playS * 1000);
    await page.screenshot({ path: `${out}/${s}-play.png` });
    await page.keyboard.up('KeyW');
    await page.close();
    console.log('shot', s);
  }
} finally { await browser?.close(); worker.stop(); }
