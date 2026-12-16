// Stage 02 · AGAWAN BASE theme in a real browser (owner, 15 Dec 2026: music that matches the stage). One person and
// bots, against the Worker under `wrangler dev`:
//  - in the Agawan lobby the theme plays (mood lobby) and the Stage 01 night drone does not
//  - at GO it switches to play, and in the last 30 s to tense; no page errors
//  - the game's own output is recorded (a tap on the audio destination) to
//    tests/reports/audio/stage02-theme.webm, with a screenshot of the lobby and of play
// Usage: npm run test:e2e:agawan-music (AUDIO_OUT=path.webm to save the recording elsewhere)
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.E2E_PORT ?? 8797);
const ROUND_S = 50;
const LOBBY_S = Number(process.env.LOBBY_S ?? 14);
const shots = `${root}tests/reports/screenshots`;
const audioDir = `${root}tests/reports/audio`;
mkdirSync(shots, { recursive: true }); mkdirSync(audioDir, { recursive: true });
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); return ok; };
const report = { moods: [] };
const worker = startWorker(PORT);
let browser;
try {
  await worker.ready;
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  // Record what the game sends to the speakers: everything connected to the destination is also sent to a recorder.
  await page.addInitScript(() => {
    const orig = AudioNode.prototype.connect;
    const taps = new WeakMap();
    window.__rec = { chunks: [], rec: null };
    AudioNode.prototype.connect = function (dest, ...rest) {
      if (dest instanceof AudioDestinationNode) {
        let tap = taps.get(this.context);
        if (!tap) {
          tap = this.context.createMediaStreamDestination(); taps.set(this.context, tap);
          const rec = new MediaRecorder(tap.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 160000 });
          rec.ondataavailable = (e) => { if (e.data.size) window.__rec.chunks.push(e.data); };
          rec.start(1000); window.__rec.rec = rec;
        }
        orig.call(this, tap);
      }
      return orig.call(this, dest, ...rest);
    };
  });
  await page.goto(`http://127.0.0.1:${PORT}/?name=Tester&autojoin=1&quality=low&teams=1&room=ag-music&startStage=STAGE_02_AGAWAN_BASE&testSeed=11&testRound=${ROUND_S}&testBriefing=1&testResults=60`);
  await page.waitForSelector('[data-testid=teams]', { timeout: 60_000 });
  await page.mouse.click(640, 120); // a first interaction unlocks sound, like a player's first click
  for (let i = 0; i < 2; i++) { await page.click('[data-testid=add-bots]'); await sleep(400); }
  const sample = async (label) => {
    const s = await page.evaluate(() => ({ music: window.__cnAgawanMusic?.(), audio: window.__cnAudio?.() }));
    report.moods.push({ label, ...s });
    return s;
  };
  await sleep(LOBBY_S * 1000);
  const lobby = await sample('lobby');
  check(lobby.music?.playing && lobby.music.mood === 'lobby', `lobby theme: ${JSON.stringify(lobby.music)}`);
  check(lobby.audio && !lobby.audio.ambience, 'Stage 01 night drone plays in the Agawan lobby');
  await page.screenshot({ path: `${shots}/stage02-music-lobby.png` });
  await page.click('[data-testid=start]');
  await page.waitForSelector('[data-testid=agawan-top]', { timeout: 60_000 });
  await sleep(6000);
  const play = await sample('play');
  check(play.music?.playing && play.music.mood === 'play', `play theme: ${JSON.stringify(play.music)}`);
  check(play.audio && !play.audio.heartbeat && !play.audio.ambience, 'heartbeat or drone under the Agawan theme');
  // Walk about a little so the recording has footsteps and the odd tag.
  for (const k of ['KeyW', 'KeyA', 'KeyW', 'KeyD']) { await page.keyboard.down(k); await sleep(1500); await page.keyboard.up(k); }
  await page.screenshot({ path: `${shots}/stage02-music-play.png` });
  await page.waitForFunction(() => window.__cnAgawanMusic?.().mood === 'tense', null, { timeout: ROUND_S * 1000 });
  await sleep(12000);
  const tense = await sample('tense');
  check(tense.music?.mood === 'tense', `last 30 s: ${JSON.stringify(tense.music)}`);
  await page.screenshot({ path: `${shots}/stage02-music-tense.png` });
  await page.waitForSelector('[data-testid=agawan-results]', { state: 'attached', timeout: 60_000 });
  await sleep(4000);
  await sample('results');
  const b64 = await page.evaluate(async () => {
    const r = window.__rec; if (!r.rec) return '';
    await new Promise((res) => { r.rec.onstop = res; r.rec.stop(); });
    const buf = await new Blob(r.chunks, { type: 'audio/webm' }).arrayBuffer();
    let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(s);
  });
  const out = process.env.AUDIO_OUT ?? `${audioDir}/stage02-theme.webm`;
  if (b64) writeFileSync(out, Buffer.from(b64, 'base64'));
  report.recording = b64 ? { path: out, bytes: Math.round(b64.length * 0.75) } : null;
  report.pageErrors = pageErrors;
  check(pageErrors.length === 0, `page errors: ${pageErrors.join(' | ')}`);
} catch (e) {
  errors.push(String(e?.stack ?? e));
} finally {
  await browser?.close();
  worker.stop();
}
report.errors = errors;
report.passed = errors.length === 0;
writeReport('stage02-agawan-music.json', report);
console.log(JSON.stringify(report, null, 2));
process.exit(errors.length ? 1 : 0);
