// Browser and bot test shards for CI (.github/workflows/checks.yml).
// Each shard runs on its own GitHub runner, in parallel, so a pull request waits for the slowest shard (~8 min)
// instead of every test one after another (~40 min). Seconds are from CI runs 50228513301 and 50234827905;
// keep each shard under ~8 min when you add a test.
//
//   node tests/ci/shards.mjs --plan <base-sha>   prints the matrix of shards a pull request must run
//   node tests/ci/shards.mjs --run <shard-id>     runs that shard's npm scripts one after another
//
// Plan rules: a pull request that only touches docs runs no browser shard; one that only touches a single stage's
// files runs that stage's shard(s) plus the match shard (switch + ceremony play every stage); anything else
// (shared code, server, UI, game, package files, CI) runs every shard. Every push to main and the nightly run use
// every shard, so nothing a skipped shard would catch goes unseen for long.
import { execSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const SHARDS = [
  { id: 'stage01-two-browsers', title: 'Stage 01 in two browsers', scripts: ['test:e2e'] }, // ~480-580 s
  { id: 'quality-hunt', title: 'Graphics tiers, colourways, The Hunt', scripts: ['test:quality:tiers', 'test:colorways', 'test:hunt'] }, // ~400 s
  { id: 'quality-startup', title: 'Graphics start-up picks', scripts: ['test:quality:startup'] }, // ~300 s
  { id: 'ui-load', title: 'UI walkthrough and 30-client load', scripts: ['test:ui', 'test:load'] }, // ~400-450 s
  { id: 'rush', title: 'Stage 03 Jingle Rush', scripts: ['test:rush', 'test:e2e:rush'] }, // ~430-510 s
  { id: 'match', title: 'Stage switch, ceremony, obstacles', scripts: ['test:e2e:switch', 'test:e2e:ceremony', 'test:obstacles'] }, // ~430-470 s
  { id: 'stage01-02', title: 'Stage 01 round and Stage 02 Agawan Base', scripts: ['test:round', 'test:teams', 'test:agawan', 'test:e2e:agawan'] }, // ~290-350 s
];

// Files that never change what the browser tests see.
const DOCS = [/^docs\//, /\.md$/, /^references\//, /^renders\//, /^tests\/reports\//, /^art\/.*\/source\//];
// Files that belong to one stage only -> the shards that test that stage.
const STAGE_FILES = [
  { shards: ['rush', 'match'], match: [/^apps\/web\/src\/stages\/rush\//, /^packages\/shared\/src\/rush\//, /^blender\/exports\/stage03\//, /^tools\/stage03\//, /^tests\/(e2e|integration)\/rush/] },
  { shards: ['stage01-02', 'match'], match: [/^apps\/web\/src\/stages\/agawan\//, /^packages\/shared\/src\/agawan\//, /^blender\/exports\/stage02\//, /^tools\/stage02\//, /^tests\/e2e\/agawan/, /^tests\/integration\/(agawan|teams)\.mjs$/] },
  { shards: ['quality-hunt'], match: [/^apps\/web\/src\/stages\/hunt\//, /^packages\/shared\/src\/hunt\//, /^tests\/integration\/hunt\.mjs$/] },
];

export function plan(files) {
  const all = SHARDS.map((s) => s.id);
  const want = new Set();
  for (const f of files) {
    if (DOCS.some((r) => r.test(f))) continue;
    const stage = STAGE_FILES.find((g) => g.match.some((r) => r.test(f)));
    if (stage) { stage.shards.forEach((s) => want.add(s)); continue; }
    // A single test file: just the shard that runs it.
    const owners = Object.entries(pkgScripts()).filter(([, cmd]) => cmd.endsWith(` ${f}`))
      .flatMap(([script]) => SHARDS.filter((s) => s.scripts.includes(script)));
    if (owners.length) { owners.forEach((o) => want.add(o.id)); continue; }
    return all; // shared code, server, UI, game, packages, CI: everything
  }
  return all.filter((id) => want.has(id));
}

let scripts;
function pkgScripts() {
  scripts ??= JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts;
  return scripts;
}

const [mode, arg] = process.argv.slice(2);
if (mode === '--plan') {
  const files = arg ? execSync(`git diff --name-only ${arg}...HEAD`, { encoding: 'utf8' }).split('\n').filter(Boolean) : null;
  const ids = files ? plan(files) : SHARDS.map((s) => s.id);
  const matrix = SHARDS.filter((s) => ids.includes(s.id)).map(({ id, title }) => ({ id, title }));
  console.error(`changed files: ${files ? files.length : 'all (no base)'}; shards: ${ids.join(', ') || 'none'}`);
  process.stdout.write(JSON.stringify(matrix));
} else if (mode === '--run') {
  const shard = SHARDS.find((s) => s.id === arg);
  if (!shard) { console.error(`Unknown shard ${arg}`); process.exit(2); }
  const failed = [];
  for (const s of shard.scripts) {
    const t = Date.now();
    console.log(`::group::npm run ${s}`);
    const r = spawnSync('npm', ['run', s], { stdio: 'inherit' });
    console.log('::endgroup::');
    const secs = Math.round((Date.now() - t) / 1000);
    if (r.status !== 0) { failed.push(s); console.log(`::error title=${s} failed::npm run ${s} failed after ${secs} s`); } else console.log(`${s} passed in ${secs} s`);
  }
  process.exit(failed.length ? 1 : 0);
}
