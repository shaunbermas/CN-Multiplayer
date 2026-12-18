// Diagnostic: relative per-pixel (GPU) cost of each stage and of each scene group, with 30 players.
// Under SwiftShader the rasteriser runs on the CPU, so a frame timed up to gl.finish() is dominated by fragment work:
// the absolute numbers mean nothing for a real GPU, but the ratios between stages, tiers and groups do.
// Usage: STAGES=01 TIERS=high ABLATE=1 SKIP_BUILD=1 NODE_PATH=$(npm root -g) npx tsx tests/e2e/gpu-cost.mjs
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { root, sleep, startWorker } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PERF_PORT ?? 8795);
const ALL = { '01': 'STAGE_01_RED_LIGHT', '02': 'STAGE_02_AGAWAN_BASE', '03': 'STAGE_03_CHRISTMAS_RUSH' };
const stages = (process.env.STAGES ?? '01,02,03').split(',');
const tiers = (process.env.TIERS ?? 'high').split(',');
const GROUPS = process.env.ABLATE === '1' || process.env.ABLATE === '2' || process.env.ABLATE === '3';
const EACH_TRANSPARENT = process.env.ABLATE === '2' || process.env.ABLATE === '3';
const EACH_MESH = process.env.ABLATE === '3';
const GROUPS_ON = process.env.ABLATE === '1' || process.env.ABLATE === '2' || process.env.ABLATE === '3';
const N = Number(process.env.FRAMES ?? 8);
const W = Number(process.env.W ?? 640), H = Number(process.env.H ?? 400);
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const worker = startWorker(PORT);
let browser;
const waitFor = async (page, fn, ms = 90_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return; await sleep(300); } throw new Error('timeout'); };
// Every animation frame is timed up to gl.finish(): wall time between finished frames.
const INIT = () => {
  const raf = window.requestAnimationFrame.bind(window);
  window.__gc = { ms: [], last: 0 };
  window.requestAnimationFrame = (cb) => raf((t) => {
    cb(t);
    const g = window.__gc; const three = window.__cnThree;
    if (!three) return;
    if (g.tick === t) return; g.tick = t; // once per frame, after the first callback (the game's own loop)
    queueMicrotask(() => {
      three.gl.getContext().finish(); const f = performance.now();
      if (g.last) g.ms.push(f - g.last); g.last = f;
    });
  });
};
async function median(page, n) {
  await page.evaluate(() => { window.__gc.ms = []; window.__gc.last = 0; });
  const t = Date.now();
  while (Date.now() - t < 120_000) { if ((await page.evaluate(() => window.__gc.ms.length)) >= n) break; await sleep(200); }
  return page.evaluate(() => { const m = window.__gc.ms.slice().sort((a, b) => a - b); return +m[Math.floor(m.length / 2)].toFixed(1); });
}
try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  {
    // The main-menu graphics check on an idle page (no game running beside it), at the measuring size.
    const ctx = await browser.newContext({ viewport: { width: W, height: H } });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${PORT}/?quality=high`);
    await waitFor(page, () => !!window.__cnRunBench);
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await page.evaluate(async ([w, h]) => (await window.__cnRunBench(w, h, 6))?.screenMs, [W, H]));
    console.log(`bench at ${W}x${H}: ${runs.map((r) => r?.toFixed(1)).join(' / ')} ms per screen`);
    await ctx.close();
  }
  for (const s of stages) for (const tier of tiers) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H } });
    await ctx.addInitScript(INIT);
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${PORT}/?name=Perf&autojoin=1&room=gc${s}${tier}${Date.now() % 1e5}&quality=${tier}&teams=1&startStage=${ALL[s]}&testSeed=7&testRound=90&testBriefing=1`);
    await waitFor(page, () => !!document.querySelector('[data-testid=add-bots]'));
    for (let i = 0; i < 12 && (await page.evaluate(() => window.__cn.players().length)) < 30; i++) { await page.evaluate(() => document.querySelector('[data-testid=add-bots]')?.click()); await sleep(400); }
    await page.evaluate(() => document.querySelector('[data-testid=start]')?.click());
    await waitFor(page, () => window.__cn.round().phase === 'active', 120_000);
    await sleep(6000);
    const base = await median(page, N);
    const info = await page.evaluate(() => { const { gl, scene } = window.__cnThree; const l = []; scene.traverse((o) => { if (o.isLight && o.visible) l.push(o.type.replace('Light', '')); }); return { lights: l.join(','), size: `${gl.domElement.width}x${gl.domElement.height}` }; });
    const bench = await page.evaluate(async () => { const { gl } = window.__cnThree; const r = await window.__cnRunBench?.(gl.domElement.width, gl.domElement.height, 6); return r ? +r.screenMs.toFixed(1) : null; });
    console.log(`\n== ${s} ${tier}: ${base} ms/frame at ${info.size}; bench ${bench} ms/screen (COST ${bench ? (base / bench).toFixed(2) : '?'}); lights ${info.lights}`);
    if (GROUPS && !EACH_TRANSPARENT) {
      // Feature ablation: switch one thing off, let shaders settle, time it, switch it back.
      const FEATURES = {
        players: `(on) => { const s = window.__cnThree.scene; s.traverse((o) => { if (/^PLAYER_|^KART_/.test(o.name)) o.visible = on; }); }`,
        lightsSpot: `(on) => window.__cnThree.scene.traverse((o) => { if (o.isSpotLight) o.visible = on; })`,
        lightsPoint: `(on) => window.__cnThree.scene.traverse((o) => { if (o.isPointLight) o.visible = on; })`,
        lightsRect: `(on) => window.__cnThree.scene.traverse((o) => { if (o.isRectAreaLight) o.visible = on; })`,
        shadows: `(on) => window.__cnThree.scene.traverse((o) => { if (o.isDirectionalLight && o.userData.cs === undefined) o.userData.cs = o.castShadow; if (o.isDirectionalLight) o.castShadow = on ? o.userData.cs : false; })`,
        envMap: `(on) => { const s = window.__cnThree.scene; if (!on) { window.__env = s.environment; s.environment = null; } else s.environment = window.__env; }`,
        fog: `(on) => { const s = window.__cnThree.scene; if (!on) { window.__fog = s.fog; s.fog = null; } else s.fog = window.__fog; }`,
        transparent: `(on) => window.__cnThree.scene.traverse((o) => { if (o.material && !Array.isArray(o.material) && o.material.transparent && !/^PLAYER_/.test(o.parent?.name ?? '')) o.visible = on; })`,
        sprites: `(on) => window.__cnThree.scene.traverse((o) => { if (o.isSprite || o.isPoints) o.visible = on; })`,
      };
      for (const [name, fn] of Object.entries(FEATURES)) {
        await page.evaluate(`(${fn})(false)`);
        await sleep(1500); await median(page, 3); // recompiles settle
        const t = await median(page, Math.max(4, N / 2));
        await page.evaluate(`(${fn})(true)`);
        await sleep(1500); await median(page, 3);
        console.log(String(+(base - t).toFixed(1)).padStart(7), name, t);
      }
      // Top-level scene children (one level), by name.
      const keys = await page.evaluate(() => {
        const { scene } = window.__cnThree; const out = [];
        window.__gcKids = scene.children.filter((o) => o.visible && !o.isLight && !/^PLAYER_/.test(o.name));
        return window.__gcKids.map((o, i) => [i, o.name || o.type, (() => { let n = 0; o.traverse((c) => { if (c.isMesh || c.isPoints || c.isSprite || c.isLine) n++; }); return n; })()]);
      });
      for (const [i, k, n] of keys) {
        if (!n) continue;
        await page.evaluate((i) => { window.__gcKids[i].visible = false; }, i);
        const t = await median(page, 4);
        await page.evaluate((i) => { window.__gcKids[i].visible = true; }, i);
        console.log(String(+(base - t).toFixed(1)).padStart(7), String(n).padStart(4), k);
      }
    }
    if (EACH_TRANSPARENT) {
      // ABLATE=2: every transparent, shaded or blended object one by one (not players), by name and material.
      // ABLATE=3: every opaque mesh instead.
      await page.evaluate((e) => { window.__gcEachMesh = e; }, EACH_MESH);
      const keys = await page.evaluate(() => {
        const { scene } = window.__cnThree; window.__gcT = [];
        const each = window.__gcEachMesh; scene.traverse((o) => { const m = o.material; if (o.visible && m && !Array.isArray(m) && (each ? (o.isMesh && !o.material.transparent) : (m.transparent || m.blending === 2)) && !/^PLAYER_|^KART_|^CONTESTANT/.test(o.parent?.name ?? '')) window.__gcT.push(o); });
        return window.__gcT.map((o, i) => [i, `${o.name || o.type} [${o.material.name || o.material.type}]`]);
      });
      for (const [i, k] of keys) {
        await page.evaluate((i) => { window.__gcT[i].visible = false; }, i);
        const t = await median(page, 4);
        await page.evaluate((i) => { window.__gcT[i].visible = true; }, i);
        console.log(String(+(base - t).toFixed(1)).padStart(7), 'T', k);
      }
    }
    await ctx.close();
  }
} finally { await browser?.close(); worker.stop(); }
