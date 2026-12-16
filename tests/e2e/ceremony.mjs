// Winner ceremony (decision 049) in a real browser, against the Worker under `wrangler dev`:
//  - a full match (Stage 01 -> 02 -> 03, short test rounds, bots) ends on the winner reveal over confetti, then the
//    podium (1st, 2nd, 3rd) and everyone else's stats below
//  - decision 050: a one-stage match ends on the same ranking ceremony
//  - decision 052: after each stage of a match the ranking (podium + list) shows, with Next stage / Main menu and no
//    countdown; the old standings screen is gone
// Screenshots go to tests/reports/screenshots/ceremony-*.png. Usage: npm run test:e2e:ceremony
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.E2E_PORT ?? 8796);
const shots = `${root}tests/reports/screenshots`;
mkdirSync(shots, { recursive: true });
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); return ok; };
const report = {};
const worker = startWorker(PORT);
let browser;

async function addBots(page, times) {
  for (let i = 0; i < times; i++) { await page.click('[data-testid=add-bots]'); await sleep(350); }
}

try {
  await worker.ready;
  browser = await chromium.launch();

  // ---- Full match: all three stages from Stage 01.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?name=Host&autojoin=1&quality=low&room=ceremony-full&testSeed=21&testRound=8&testBriefing=1&testStages=3&testResults=8&testAutoNext=1&testFinalResults=40`);
    await page.waitForSelector('[data-testid=start]', { timeout: 60_000 });
    await addBots(page, 2);
    await page.click('[data-testid=start]');
    // Decision 052: the ranking after Stage 01 (test rooms move on after 8 s; real rooms wait for the host).
    // Read the screen in the same browser task that sees it: on a slow runner the 8 s test ranking can be gone by the
    // time a separate evaluate runs (the next stage's street is built while it shows).
    const after1 = await (await page.waitForFunction(() => {
      if (!document.querySelector('[data-testid=stage-ranking] [data-testid=podium]')) return null;
      return {
        head: document.querySelector('[data-testid=stage-ranking-head]')?.textContent ?? '',
        places: [1, 2, 3].map((i) => document.querySelector(`[data-testid=podium-${i}] .cer-pname`)?.textContent ?? ''),
        next: !!document.querySelector('[data-testid=next-stage]'), menu: !!document.querySelector('[data-testid=exit]'),
        countdown: /starts in|in \d+ s/i.test(document.querySelector('[data-testid=results]')?.textContent ?? ''),
        reveal: !!document.querySelector('[data-testid=ceremony-reveal]'),
      };
    }, null, { timeout: 120_000, polling: 100 })).jsonValue();
    report.afterStage1 = after1;
    check(/Stage 01 complete/.test(after1.head) && /Ranking so far/.test(after1.head), `ranking after Stage 01: ${after1.head}`);
    check(after1.places.every((x) => x.length > 0), `podium after Stage 01: ${JSON.stringify(after1.places)}`);
    check(after1.next && after1.menu, 'Next stage and Main menu buttons after a stage');
    check(!after1.countdown, 'no countdown to the next stage');
    check(!after1.reveal, 'the winner reveal is only for the end of the match');
    await page.screenshot({ path: `${shots}/ceremony-after-stage.png` });
    await page.evaluate(() => document.querySelector('.ceremony')?.scrollTo(0, 99999));
    await sleep(300);
    await page.screenshot({ path: `${shots}/ceremony-after-stage-buttons.png` });
    // The final results of a full match keep the ceremony. How long the reveal holds is timed in the page: a slow
    // runner can take seconds per round trip, so timing it from here measured the runner, not the reveal.
    await page.evaluate(() => {
      const w = (window.__revealT = { reveal: -1, podium: -1 });
      const look = () => {
        const st = document.querySelector('[data-testid=ceremony]')?.getAttribute('data-step');
        if (st === 'reveal' && w.reveal < 0) w.reveal = performance.now();
        if (st === 'podium' && w.podium < 0) w.podium = performance.now();
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-step'] });
      look();
    });
    await page.waitForSelector('[data-testid=ceremony]', { timeout: 180_000 });
    const reveal = await page.evaluate(() => ({
      step: document.querySelector('[data-testid=ceremony]')?.getAttribute('data-step'),
      name: document.querySelector('.cer-name')?.textContent ?? '',
      confetti: !!document.querySelector('[data-testid=confetti]'),
    }));
    report.reveal = reveal;
    check(reveal.step === 'reveal', `ceremony opens on the reveal, got ${reveal.step}`);
    check(reveal.name.length > 0, 'winner name in the reveal');
    check(reveal.confetti, 'confetti canvas');
    await sleep(1200); // the name pops in at 1 s
    await page.screenshot({ path: `${shots}/ceremony-reveal.png` });
    await page.waitForSelector('[data-testid=podium]', { timeout: 10_000 });
    const held = await page.evaluate(() => (window.__revealT.podium - window.__revealT.reveal) / 1000);
    report.revealHeldS = +held.toFixed(2);
    check(held >= 3, `the reveal holds for a few seconds, held ${held.toFixed(2)} s`);
    await sleep(1600);
    const podium = await page.evaluate(() => ({
      places: [1, 2, 3].map((i) => document.querySelector(`[data-testid=podium-${i}] .cer-pname`)?.textContent ?? ''),
      rest: document.querySelectorAll('[data-testid=ceremony-rest] tbody tr').length,
      me: document.querySelector('[data-testid=ceremony-me]')?.textContent ?? '',
    }));
    report.podium = podium;
    check(podium.places.every((x) => x.length > 0), `three podium places: ${JSON.stringify(podium.places)}`);
    check(podium.places[0].replace(' (you)', '') === reveal.name, `podium 1st (${podium.places[0]}) matches the reveal (${reveal.name})`);
    check(podium.rest > 0, 'everyone else is listed below the podium');
    check(/You (placed|finished)/.test(podium.me), `your line: ${podium.me}`);
    await page.screenshot({ path: `${shots}/ceremony-podium.png` });
    await page.evaluate(() => document.querySelector('.ceremony')?.scrollTo(0, 99999));
    await sleep(300);
    await page.screenshot({ path: `${shots}/ceremony-list.png` });
    check(pageErrors.length === 0, `full match page errors: ${pageErrors.join(' | ')}`);
    await page.close();
  }

  // ---- One-stage match: it ends on the ranking ceremony too (decision 050). The results stay up 60 s (the test
  // maximum): with 20 s, GitHub's slow runner sometimes reached the check after the room had left the results.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`http://127.0.0.1:${PORT}/?name=Solo&autojoin=1&quality=low&room=ceremony-one&testSeed=22&testRound=6&testBriefing=1&testStages=1&testResults=60`);
    await page.waitForSelector('[data-testid=start]', { timeout: 60_000 });
    await addBots(page, 1);
    await page.click('[data-testid=start]');
    await page.waitForSelector('[data-testid=final]', { timeout: 60_000 });
    await sleep(500);
    await page.waitForSelector('[data-testid=podium]', { timeout: 10_000 });
    const one = await page.evaluate(() => ({ ceremony: !!document.querySelector('[data-testid=ceremony]'), podium: !!document.querySelector('[data-testid=podium]'), eyebrow: document.querySelector('.cer-head .eyebrow')?.textContent ?? '', phase: window.__cn?.round().phase }));
    report.oneStage = one;
    check(one.ceremony && one.podium, 'a one-stage match ends on the ranking ceremony too');
    check(/1 stage/.test(one.eyebrow), `one-stage eyebrow: ${one.eyebrow}`);
    await page.close();
  }
} catch (e) {
  errors.push(`crashed: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  worker.stop();
}
report.errors = errors;
report.passed = errors.length === 0;
writeReport('ceremony.json', report);
console.log(JSON.stringify(report, null, 2));
process.exit(errors.length ? 1 : 0);
