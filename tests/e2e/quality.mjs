// Graphics quality check (decision 026), in headless Chromium against the Worker under `wrangler dev`.
//  - each pinned tier (?quality=low|medium|high) turns on exactly the effects STAGE_01_LIGHTING.json lists:
//    dynamic lights, the moon's shadow (High), dust motes, haze cards; no asset problems or console errors
//  - with no ?quality, the game starts on High, and the adaptive monitor steps down when frames are slow.
//    Software WebGL here is far slower than any real GPU, so it must reach Low and keep rendering.
//  - per tier: draw calls, triangles, shader programs and the software-rendered frame rate (for comparison
//    between tiers only; a real GPU is many times faster), plus a screenshot of each tier
// Builds the web app first unless SKIP_BUILD=1. Usage: npm run test:quality
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const lighting = JSON.parse(readFileSync(`${root}blender/exports/STAGE_01_LIGHTING.json`, 'utf8'));

const PORT = Number(process.env.QUALITY_PORT ?? 8796);
const shots = `${root}tests/reports/screenshots`;
mkdirSync(shots, { recursive: true });
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
// QUALITY_PART=tiers runs only the three pinned tiers, QUALITY_PART=startup only the start-up picks (Auto on a GPU,
// software, Intel); unset runs both. CI runs the two halves in parallel shards (tests/ci/shards.mjs).
const PART = process.env.QUALITY_PART ?? 'all';
const runTiers = PART !== 'startup', runStartup = PART !== 'tiers';
const errors = [];
const tiers = {};
let auto = null;
const worker = startWorker(PORT);
let browser;

const waitFor = async (fn, label, ms = 60_000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await fn()) return; await sleep(250); }
  throw new Error(`Timed out: ${label}`);
};
const expectedLights = (q) => {
  const want = lighting.qualityTiers[q].dynamicLights;
  // Lights that followed the retired Shepherd placeholder are not used with The Watcher (decision 023).
  // The spec's ambient block is a hemisphere light on every tier, named so the red-light dimming can find it.
  return ['LGT_STG01_Ambient', ...lighting.lights.filter((l) => !l.follows?.startsWith('ENM_Shepherd_Placeholder')).map((l) => l.id)
    .filter((id) => want === 'all' || want.some((p) => (p.endsWith('*') ? id.startsWith(p.slice(0, -1)) : id === p)))];
};
const fpsOver = (page, ms) => page.evaluate((ms) => new Promise((done) => {
  let n = 0; const t0 = performance.now();
  const tick = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(n / ((performance.now() - t0) / 1000)); };
  requestAnimationFrame(tick);
}), ms);

async function openPage(name, query) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`${name}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${name}: ${m.text()}`); });
  await page.goto(`http://127.0.0.1:${PORT}/?name=${name}&autojoin=1${query}`);
  await waitFor(() => page.evaluate(() => { const a = window.__cn?.assets(); return a?.environment === 'ready' && a?.watcher === 'ready'; }), `${name}: stage loaded`, 120_000);
  return { ctx, page, consoleErrors };
}

try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

  // ---- each pinned tier shows exactly its effects
  for (const q of runTiers ? ['low', 'medium', 'high'] : []) {
    const { ctx, page, consoleErrors } = await openPage(`Q${q}`, `&quality=${q}`);
    await sleep(2500); // shader compiles and first shadow pass
    const a = await page.evaluate(() => window.__cn.assets());
    const qs = await page.evaluate(() => window.__cn.quality());
    const tier = lighting.qualityTiers[q];
    const want = expectedLights(q).sort();
    const got = [...a.effects.lights].sort();
    if (qs.tier !== q || !qs.pinned) errors.push(`${q}: quality state ${qs.tier} (pinned ${qs.pinned})`);
    if (want.join() !== got.join()) errors.push(`${q}: lights ${got.join(', ')}; expected ${want.join(', ')}`);
    const wantShadows = Array.isArray(tier.shadows) ? tier.shadows : [];
    if (a.effects.shadows.join() !== wantShadows.join()) errors.push(`${q}: shadow casters ${a.effects.shadows.join(', ') || 'none'}; expected ${wantShadows.join(', ') || 'none'}`);
    if (a.effects.dust !== 0) errors.push(`${q}: dust ${a.effects.dust}; expected 0 (owner: no floating particles)`);
    if (a.effects.haze !== !!tier.hazeCards) errors.push(`${q}: haze ${a.effects.haze}; expected ${!!tier.hazeCards}`);
    if (a.problems.length) errors.push(`${q}: asset problems ${a.problems.join('; ')}`);
    // Stage 1.5: atmosphere, painted surroundings, midground trees and the sky environment map per tier.
    const want15 = {
      low: { sky: 'gradient+moon', cones: 10, mist: 0, post: 'none', wash: false, shroud: true },
      medium: { sky: 'gradient+moon+stars+clouds', cones: 10, mist: 0, post: 'none', wash: true, shroud: true },
      high: { sky: 'gradient+moon+stars+clouds', cones: 10, mist: 0, groundMist: 'shader', post: 'bloom+grade', wash: true, shroud: true },
    }[q];
    for (const [k, v] of Object.entries(want15)) if (a.atmosphere[k] !== v) errors.push(`${q}: atmosphere.${k} ${a.atmosphere[k]}; expected ${v}`);
    // Stage 01 refinement (Phase 04): six painted layers, no tree cutouts, no midground trees, no 3D trees at all.
    const matte = JSON.parse(readFileSync(`${root}blender/exports/stage01/matte/STAGE_01_MATTE_LAYERS.json`, 'utf8'));
    if (a.surroundings.layers !== matte.layers.length || a.surroundings.cutouts !== 0 || a.surroundings.problems.length)
      errors.push(`${q}: surroundings ${JSON.stringify(a.surroundings)}; expected ${matte.layers.length} layers, 0 cutouts`);
    // Decision 037: cutout props and cutout trees in the middle distance (no 3D trees), all from the props manifest.
    const mid = JSON.parse(readFileSync(`${root}blender/exports/stage01/props/STG01_MIDGROUND_PROPS.json`, 'utf8'));
    const wantProps = mid.placements.filter((p) => !p.tree).length, wantTrees = mid.placements.length - wantProps;
    if (a.midground.props !== wantProps || a.midground.trees !== wantTrees || a.midground.problems.length || !(a.midground.glows > 0))
      errors.push(`${q}: midground ${JSON.stringify(a.midground)}; expected ${wantProps} props, ${wantTrees} trees, lamp glows`);
    // Phase 05: Watcher materials upgraded at runtime, three signal lens materials driven (decision 041: the
    // doll has one body material plus the three eye-state materials).
    if (!(a.watcherLook?.upgraded?.length >= 4) || a.watcherLook?.lensMaterials !== 3) errors.push(`${q}: watcher look ${JSON.stringify(a.watcherLook)}`);
    if (a.environmentMap !== (q !== 'low')) errors.push(`${q}: sky environment map ${a.environmentMap}; expected ${q !== 'low'} (off on Low)`);
    if (!(a.foliageTrianglesRemoved > 2000)) errors.push(`${q}: cone trees were not stripped (${a.foliageTrianglesRemoved} triangles removed)`);
    const fps = await fpsOver(page, 3000);
    const info = await page.evaluate(() => window.__cn.renderInfo());
    // A software-rendered High frame can take many seconds on a 2-core CI runner; a screenshot waits for one.
    await page.screenshot({ path: `${shots}/quality_${q}.png`, timeout: 120_000 });
    tiers[q] = { atmosphere: a.atmosphere, cutouts: a.surroundings.cutouts, lights: got.length, shadows: a.effects.shadows, dust: a.effects.dust, haze: a.effects.haze, draw_calls: info.calls, triangles: info.triangles, shader_programs: info.programs, software_fps: +fps.toFixed(1) };
    errors.push(...consoleErrors);
    await ctx.close();
  }

  // ---- default on a machine with a graphics chip: starts on High; the adaptive monitor protects the frame rate
  // (decision 090: this runner draws in software, which starts on Low, so a GPU name is given; checked below).
  if (runStartup) {
    const { ctx, page, consoleErrors } = await openPage('Qauto', '&gpu=Apple%20M2');
    const first = await page.evaluate(() => window.__cn.quality());
    const startTier = first.changes[0]?.from.split('@')[0] ?? first.tier;
    if (first.pinned) errors.push('default page is pinned');
    if (startTier !== 'high') errors.push(`default page started on ${startTier}, expected high`);
    await waitFor(() => page.evaluate(() => window.__cn.quality().tier === 'low'), 'adaptive monitor reaches low on software WebGL', 60_000)
      .catch(() => {});
    const qs = await page.evaluate(() => window.__cn.quality());
    if (qs.tier !== 'low') errors.push(`adaptive monitor stopped at ${qs.tier} (changes: ${JSON.stringify(qs.changes)})`);
    await sleep(1500);
    const a = await page.evaluate(() => window.__cn.assets());
    if (a.environment !== 'ready' || a.watcher !== 'ready' || a.quality !== 'low') errors.push(`after stepping down: env ${a.environment}, watcher ${a.watcher}, tier ${a.quality}`);
    const fps = await fpsOver(page, 2000);
    if (!(fps > 0)) errors.push('page stopped rendering after stepping down');
    auto = { started_on: startTier, changes: qs.changes.map((c) => `${c.from} -> ${c.to} at ${c.fps} fps`), final_tier: qs.tier, software_fps_after: +fps.toFixed(1) };
    errors.push(...consoleErrors);
    await ctx.close();
  }

  // ---- integrated Intel graphics (owner 15 Dec 2026: old Intel Macs without lag): Auto starts on Low at 1x, no MSAA
  // ---- decision 090: no graphics chip (this runner's software renderer) starts on Low at 0.6x (final pass, 18 Dec)
  if (runStartup) {
    const { ctx, page, consoleErrors } = await openPage('Qsoft', '');
    const q0 = await page.evaluate(() => window.__cn.quality());
    const start = q0.changes[0]?.from ?? `${q0.tier}@${q0.dpr}x`;
    if (!/^low@0\.6x/.test(start)) errors.push(`software renderer started on ${start}, expected low@0.6x`);
    errors.push(...consoleErrors);
    await ctx.close();
  }
  let intel = null;
  if (runStartup) {
    const { ctx, page, consoleErrors } = await openPage('Qintel', '&gpu=ANGLE%20(Intel%20Inc.%2C%20Intel(R)%20HD%20Graphics%206000%20OpenGL%20Engine)');
    const qs = await page.evaluate(() => window.__cn.quality());
    const aa = await page.evaluate(() => document.querySelector('canvas')?.getContext('webgl2')?.getContextAttributes()?.antialias ?? null);
    const startTier = qs.changes[0]?.from.split('@')[0] ?? qs.tier;
    if (startTier !== 'low' || qs.pinned) errors.push(`Intel graphics: started on ${startTier} (pinned ${qs.pinned}), expected Auto on low`);
    if (!(qs.dpr <= 1)) errors.push(`Intel graphics: resolution ${qs.dpr}x, expected at most 1x`);
    if (aa !== false) errors.push(`Intel graphics: antialias ${aa}, expected false`);
    intel = { gpu: qs.gpu, started_on: startTier, dpr: qs.dpr, antialias: aa };
    errors.push(...consoleErrors);
    await ctx.close();
  }

  const report = {
    result: errors.length ? 'FAIL' : 'PASS', errors, date: new Date().toISOString(), part: PART,
    renderer: 'headless Chromium, software WebGL (SwiftShader); frame rates compare tiers only',
    tiers, adaptive_default: auto, intel_graphics: intel,
    screenshots: (runTiers ? ['low', 'medium', 'high'] : []).map((q) => `tests/reports/screenshots/quality_${q}.png`),
  };
  writeReport(PART === 'all' ? 'quality.json' : `quality-${PART}.json`, report);
  console.log(JSON.stringify(report, null, 2));
} catch (e) {
  errors.push(String(e?.stack ?? e));
  console.error(e);
} finally {
  await browser?.close();
  worker.stop();
}
process.exit(errors.length ? 1 : 0);
