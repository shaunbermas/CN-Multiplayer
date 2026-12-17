// Stage start-up: how long the loading screen stays up, and whether play starts smoothly (owner, 17 Dec 2026: "The
// loading of the game is too long, it's lag when it starts"). For each stage, one fresh page joins with 30 players
// and records, from the moment the loading screen goes away:
//  - long frames (over 100 ms) in the next 6 s, and the longest one
//  - shader programs compiled after the stage was shown (each one is a hitch on a real Mac)
//  - the start-up probe's steps when the quality is not pinned (AUTO=1)
// Usage: STAGES=01 SKIP_BUILD=1 NODE_PATH=$(npm root -g) npx tsx tests/e2e/startup.mjs   (AUTO=1 for Auto quality)
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PERF_PORT ?? 8791);
const ALL = { '01': 'STAGE_01_RED_LIGHT', '02': 'STAGE_02_AGAWAN_BASE', '03': 'STAGE_03_CHRISTMAS_RUSH' };
const stages = (process.env.STAGES ?? '01,02,03').split(',');
const auto = process.env.AUTO === '1';
const tier = process.env.TIER ?? 'high';
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const INIT = () => {
  const raf = window.requestAnimationFrame.bind(window);
  window.__su = { gaps: [], last: 0, shownAt: 0, programsAtShow: -1 };
  window.requestAnimationFrame = (cb) => raf((t) => { const s = window.__su; if (s.shownAt && t !== s.lastT) { if (s.last) s.gaps.push(t - s.last); s.last = t; s.lastT = t; } cb(t); });
  const poll = () => {
    const s = window.__su;
    if (!s.shownAt && window.__cnThree && window.__cn && !document.querySelector('[data-testid=loading]') && window.__cn.renderInfo().calls > 0) {
      s.shownAt = performance.now(); s.programsAtShow = window.__cnThree.gl.info.programs?.length ?? 0;
    }
    if (!s.shownAt) setTimeout(poll, 20);
  };
  setTimeout(poll, 20);
};
const rows = [];
const worker = startWorker(PORT);
let browser;
try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const s of stages) {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 450 } });
    await ctx.addInitScript(INIT);
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${PORT}/?name=Perf&autojoin=1&room=su${s}${Date.now() % 1e5}${auto ? '' : `&quality=${tier}`}&startStage=${ALL[s]}&testSeed=7&testBriefing=1`);
    const t = Date.now();
    while (Date.now() - t < 120_000 && !(await page.evaluate(() => window.__su.shownAt).catch(() => 0))) await sleep(100);
    const shownS = (Date.now() - t0) / 1000;
    await sleep(6000);
    const row = await page.evaluate(() => {
      const s = window.__su; const g = s.gaps;
      return { long_frames: g.filter((x) => x > 100).length, longest_ms: Math.round(Math.max(0, ...g)), frames: g.length,
        compiled_after_shown: (window.__cnThree.gl.info.programs?.length ?? 0) - s.programsAtShow,
        probe: window.__cn.renderInfo().probe, tier: window.__cn.quality().tier, dpr: window.__cn.quality().dpr };
    });
    row.stage = s; row.shown_after_s = +shownS.toFixed(1);
    rows.push(row);
    console.log(JSON.stringify(row));
    await ctx.close();
  }
} finally { await browser?.close(); worker.stop(); }
writeReport(`startup${auto ? '-auto' : ''}.json`, { date: new Date().toISOString(), rows });
