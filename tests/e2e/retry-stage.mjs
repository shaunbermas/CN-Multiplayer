// Retry stage (owner, 16 Dec 2026): after every stage the host can replay it from the ranking screen instead of going
// back to the main menu. For each stage: play a short seeded stage with random players, check the ranking shows
// Retry Stage NN, press it, and check the same stage starts again. Screenshots of each ranking footer.
// Usage: SKIP_BUILD=1 NODE_PATH=$(npm root -g) npx tsx tests/e2e/retry-stage.mjs [outDir]
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.RETRY_PORT ?? 8792);
const out = process.argv[2] ?? `${root}tests/reports/screenshots/retry-stage`;
const ALL = { '01': 'STAGE_01_RED_LIGHT', '02': 'STAGE_02_AGAWAN_BASE', '03': 'STAGE_03_CHRISTMAS_RUSH' };
const stages = (process.env.STAGES ?? '01,02,03').split(',');
mkdirSync(out, { recursive: true });
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const worker = startWorker(PORT);
const errors = [], steps = [];
const check = (ok, label) => { steps.push([label, !!ok]); if (!ok) errors.push(label); };
let browser;
const waitFor = async (page, fn, label, ms = 120_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return; await sleep(250); } throw new Error(`Timed out: ${label}`); };
try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const s of stages) {
    const page = await (await browser.newContext({ viewport: { width: 1672, height: 941 } })).newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?name=Host&autojoin=1&room=retry${s}${Date.now() % 1e5}&quality=low&teams=1&startStage=${ALL[s]}&testSeed=11&testRound=8&testBriefing=1&ceremonyNow=1`);
    await waitFor(page, () => !!document.querySelector('[data-testid=add-bots]'), 'lobby');
    for (let i = 0; i < 2; i++) { await page.evaluate(() => document.querySelector('[data-testid=add-bots]')?.click()); await sleep(400); }
    await page.evaluate(() => document.querySelector('[data-testid=start]')?.click());
    await waitFor(page, () => window.__cn.round().phase === 'results', `stage ${s} results`);
    await waitFor(page, () => !!document.querySelector('[data-testid=retry-stage]'), `stage ${s} retry button`, 20_000).catch(() => {});
    const label = await page.evaluate(() => document.querySelector('[data-testid=retry-stage]')?.textContent ?? '');
    check(label.includes(`Retry Stage ${s}`), `stage ${s}: ranking shows "Retry Stage ${s}" (got "${label}")`);
    await page.evaluate(() => document.querySelector('[data-testid=retry-stage]')?.scrollIntoView());
    await sleep(800);
    await page.screenshot({ path: `${out}/${s}-ranking.png` });
    const roundBefore = await page.evaluate(() => window.__cn.round().seed);
    await page.click('[data-testid=retry-stage]');
    await waitFor(page, () => ['briefing', 'countdown', 'active'].includes(window.__cn.round().phase), `stage ${s} replay`, 20_000);
    const r = await page.evaluate(() => window.__cn.round());
    check(r.stage === ALL[s], `stage ${s}: the same stage starts again (${r.stage})`);
    check(pageErrors.length === 0, `stage ${s}: no page errors (${pageErrors.join(' | ')})`);
    void roundBefore;
    await page.close();
  }
} catch (e) { errors.push(String(e)); } finally { await browser?.close(); worker.stop(); }
for (const [l, ok] of steps) console.log(`${ok ? 'PASS' : 'FAIL'} ${l}`);
writeReport('retry-stage.json', { steps, errors });
console.log(errors.length ? `Retry stage browser test: FAIL\n${errors.join('\n')}` : 'Retry stage browser test: PASS');
process.exit(errors.length ? 1 : 0);
