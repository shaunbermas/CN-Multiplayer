// Snapshot bandwidth per stage with 30 players (1 client + 29 bots), against `wrangler dev`.
// Reports bytes per snapshot and kB/s per client during play. Usage: npm run test:netsize
import { execSync } from 'node:child_process';
import { RoomClient, DEFAULT_STAGE_ID, AGAWAN_STAGE_ID, RUSH_STAGE_ID } from '../../packages/shared/src/index.ts';
import { root, sleep, startWorker, writeReport } from '../lib.mjs';

const PORT = Number(process.env.NET_PORT ?? 8799);
if (process.env.SKIP_BUILD !== '1') execSync('npm run build', { cwd: root, stdio: 'ignore' });
const worker = startWorker(PORT);
const out = {};
try {
  await worker.ready;
  for (const [name, stage] of [['01', DEFAULT_STAGE_ID], ['02', AGAWAN_STAGE_ID], ['03', RUSH_STAGE_ID]]) {
    const room = `netsize-${name}-${Date.now() % 100000}`;
    const c = await RoomClient.connect(`ws://127.0.0.1:${PORT}/api/room/${room}/ws`, 'Host');
    c.fillBots();
    const t0 = Date.now();
    while (c.players.size < 30 && Date.now() - t0 < 8000) await sleep(50);
    c.start({ startStage: stage, seed: 7, briefingS: 1 });
    while (c.round.phase !== 'active' && Date.now() - t0 < 20000) await sleep(50);
    await sleep(1500);
    let bytes = 0, snaps = 0, other = 0;
    const ws = c.ws ?? c.socket;
    const onMsg = (e) => { const s = typeof e.data === 'string' ? e.data : ''; if (s.startsWith('{"t":"snap"')) { snaps++; bytes += s.length; if (process.env.DUMP && snaps === 50) console.log(s); } else other += s.length; };
    ws.addEventListener('message', onMsg);
    await sleep(5000);
    ws.removeEventListener('message', onMsg);
    out[name] = { snaps, bytesPerSnap: Math.round(bytes / Math.max(1, snaps)), kBps: +((bytes + other) / 5 / 1024).toFixed(1) };
    console.log(name, out[name]);
    c.close?.();
  }
  writeReport('snapshot-size', out);
} finally { worker.stop?.(); worker.kill?.(); }
process.exit(0);
