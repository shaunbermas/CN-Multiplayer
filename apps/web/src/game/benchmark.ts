// Graphics check on the main menu (owner, 17 Dec 2026: "When they just enter the room (Main menu) decide already the
// quality for them to prevent them experiencing any delays or any lag"; "Make sure that this game is lag free ... even
// without any GPU included").
//
// While the player is on the main menu, a hidden WebGL canvas the size of the game view draws a few full screens of a
// shader that costs about what one pixel of the game costs (several lights, fog, noise), timed up to gl.finish(). The
// time for one screen says how fast this machine shades pixels; COST says how many such screens each tier of the
// heaviest stage takes (measured against the real stages, see docs/PERFORMANCE.md). The best tier and resolution that
// fit in the frame budget become the starting setting for every stage, before anything is joined or loaded. The
// stage's own hidden check behind the loading screen (decision 088) can still adjust it, and the in-play monitor too.
//
// No three.js here: the menu chunk stays small. The result is remembered per graphics chip, so it runs once.

/**
 * Screens of the benchmark shader one frame of the heaviest stage (Stage 01) costs, per tier, at the same resolution.
 * An estimate from the shaders (lights, reflections, shadow, mist, overdraw and post-processing per pixel), not a
 * measurement: this container has no GPU. It only picks the starting point; each stage's hidden check behind its
 * loading screen (decision 088) measures the real thing and remembers the correction for the next load.
 */
export const COST = { high: 6, medium: 4, low: 2 } as const;
/** Milliseconds of shading a frame may take (60 fps leaves room for the game logic and the browser). */
export const BUDGET_MS = 9;

export type BenchTier = keyof typeof COST;
export interface BenchResult { gpu: string; screenMs: number; px: number; tier: BenchTier; dpr: number; at: number; v: number }

const KEY = 'cn-trials-bench-v2'; // v2 (decision 092): measure again after the all-stage pass
const VERSION = 1;

const FRAG = `precision highp float;
uniform vec2 uRes; uniform float uT;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 p = vec3(uv.x * 80.0 - 40.0, n(uv * 40.0) * 0.2, uv.y * 160.0 - 160.0);
  vec3 nrm = normalize(vec3(n(p.xz * 3.0) - 0.5, 4.0, n(p.zx * 3.0 + uT) - 0.5));
  vec3 v = normalize(vec3(0.0, 2.0, 5.0) - p);
  vec3 c = vec3(0.04);
  for (int i = 0; i < 8; i++) {
    vec3 lp = vec3(float(i) * 11.0 - 38.0, 20.0, -float(i) * 20.0);
    vec3 l = lp - p; float d = length(l); l /= d;
    float a = 1.0 / (1.0 + d * d * 0.002);
    float diff = max(dot(nrm, l), 0.0);
    float spec = pow(max(dot(reflect(-l, nrm), v), 0.0), 48.0);
    c += (diff * vec3(0.8, 0.7, 0.6) + spec) * a;
  }
  float fog = 1.0 - exp(-0.0004 * dot(p, p));
  gl_FragColor = vec4(mix(c, vec3(0.1, 0.12, 0.14), fog), 1.0);
}`;

function readCache(): BenchResult | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as BenchResult | null;
    return r && r.v === VERSION ? r : null;
  } catch { return null; }
}

/** The remembered result for this graphics chip, if any. */
export function cachedBench(gpu: string): BenchResult | null {
  const r = readCache();
  return r && r.gpu === gpu ? r : null;
}

/** Picks the best tier and resolution whose estimated frame fits the budget. */
export function pickSetting(screenMsAtPx: number, px: number, dprs: number[], viewPx: number): { tier: BenchTier; dpr: number } {
  for (const tier of ['high', 'medium', 'low'] as BenchTier[]) {
    for (const dpr of dprs) {
      const ms = (screenMsAtPx / px) * viewPx * dpr * dpr * COST[tier];
      if (ms <= BUDGET_MS) return { tier, dpr };
    }
  }
  return { tier: 'low', dpr: dprs[dprs.length - 1] };
}

/**
 * Times the benchmark (a few animation frames, a fraction of a second on a laptop) and returns ms per screen of
 * `px` pixels. Resolves null when WebGL is unavailable.
 */
export function runBench(width: number, height: number, frames = 6): Promise<{ screenMs: number; px: number } | null> {
  return new Promise((resolve) => {
    const c = document.createElement('canvas');
    c.width = Math.max(64, Math.round(width)); c.height = Math.max(64, Math.round(height));
    const gl = c.getContext('webgl', { antialias: false, depth: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) { resolve(null); return; }
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }'));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { resolve(null); return; }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, c.width, c.height);
    gl.uniform2f(gl.getUniformLocation(prog, 'uRes'), c.width, c.height);
    const uT = gl.getUniformLocation(prog, 'uT');
    const times: number[] = [];
    const px1 = new Uint8Array(4);
    let i = 0;
    const step = () => {
      const t0 = performance.now();
      gl.uniform1f(uT, i * 0.37);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1); // waits for the draw (finish() alone may not)
      const dt = performance.now() - t0;
      if (i++ >= 2) times.push(dt); // the first draws include the compile and the driver's warm-up
      if (times.length < frames) { requestAnimationFrame(step); return; }
      times.sort((a, b) => a - b);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      resolve({ screenMs: times[times.length >> 1], px: c.width * c.height });
    };
    requestAnimationFrame(step);
  });
}

/** Runs the benchmark (unless remembered) and stores the chosen setting. */
export async function benchmarkDevice(gpu: string, viewW: number, viewH: number, dprs: number[]): Promise<BenchResult | null> {
  const cached = cachedBench(gpu);
  if (cached) return cached;
  // Measured at a quarter of the view's pixels (fast on a weak machine), then scaled: shading cost is per pixel.
  const r = await runBench(viewW * 0.5, viewH * 0.5);
  if (!r) return null;
  const pick = pickSetting(r.screenMs, r.px, dprs, viewW * viewH);
  const res: BenchResult = { gpu, screenMs: +r.screenMs.toFixed(2), px: r.px, tier: pick.tier, dpr: pick.dpr, at: Date.now(), v: VERSION };
  try { localStorage.setItem(KEY, JSON.stringify(res)); } catch { /* private mode: measured again next time */ }
  return res;
}

// Test hook (tests/e2e/gpu-cost.mjs calibrates COST against the real stages).
if (typeof window !== 'undefined') (window as unknown as { __cnRunBench?: typeof runBench }).__cnRunBench = runBench;
