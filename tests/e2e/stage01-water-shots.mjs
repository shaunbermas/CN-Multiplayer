// Before/after review shots for Stage 01 puddles, ground mist and light cones (decision 081), against `wrangler dev`.
// Usage: tsx tests/e2e/stage01-water-shots.mjs <out-dir relative to the repo> [quality=high]
// Software WebGL (SwiftShader): the pictures are right, the frame rate is not.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { root, sleep, startWorker } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = `${root}${process.argv[2] ?? 'tests/reports/stage01-water'}`;
const quality = process.argv[3] ?? 'high';
mkdirSync(out, { recursive: true });
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });

// Game coordinates: start line z 0, finish z -160, The Watcher near z -185. Puddles from the environment GLB.
const VIEWS = {
  gameplay: null, // the normal third-person camera at spawn, own contestant in the mist
  puddle_close: { pos: [7, 2.4, -108], look: [6.4, 0, -116.5] },
  puddles_lane: { pos: [0, 2.6, -8], look: [2, 0, -24] },
  puddle_lamp: { pos: [-14, 3, -100], look: [-20.4, 0, -117] },
  midfield_to_watcher: { pos: [6, 3, -80], look: [0, 10, -185] },
  field_low: { pos: [0, 1.7, -30], look: [0, 1.2, -90] },
  overview_high: { pos: [60, 45, 40], look: [0, 0, -100] },
};

const PORT = Number(process.env.VIEWS_PORT ?? 8796);
const worker = startWorker(PORT);
let browser;
const errors = [];
try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${PORT}/?name=Viewer&autojoin=1&quality=${quality}&testSeed=12345&testRound=40&testBriefing=1`);
  const t = Date.now();
  while (Date.now() - t < 120_000) {
    if (await page.evaluate(() => { const a = window.__cn?.assets(); return a?.environment === 'ready' && a?.watcher === 'ready'; })) break;
    await sleep(500);
  }
  await page.evaluate(() => document.querySelectorAll('.hud, .panel, .overlay, header, footer').forEach((e) => { e.style.visibility = 'hidden'; }));
  const info = {};
  for (const [name, v] of Object.entries(VIEWS)) {
    await page.evaluate((v) => { window.__cnView = v ?? undefined; }, v);
    await sleep(4000);
    await page.screenshot({ path: `${out}/${name}.png` });
    info[name] = await page.evaluate(() => ({ ...window.__cn.renderInfo(), water: window.__cn.assets().water, wet: window.__cn.assets().wetCells }));
  }
  writeFileSync(`${out}/shots.json`, JSON.stringify({ quality, date: new Date().toISOString(), errors, info }, null, 2));
  console.log(JSON.stringify({ out, errors, info }, null, 2));
} finally {
  await browser?.close();
  worker.stop();
}
process.exit(errors.length ? 1 : 0);
