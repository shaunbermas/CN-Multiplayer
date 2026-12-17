// Jingle Rush effects (decision 067, owner 15 Dec 2026: "The effects can be improved especially when user uses a power
// up and shift speed boost. Not just triangle. Use an actual effects but keep it optimize"; "make the effects more
// actual game effects and not just like a blocking shape effect. Show it similar to the ones we made in other stages,
// on wet area. Include also on the wheels the effect of splash and also in dirt, and snow"; "the ice should crack
// when more than 2 players are within that thin ice").
//
// One CPU particle pool per blend mode (two draw calls for every particle in the stage): soft round puffs and
// four-point sparkles from a small generated sprite sheet, each particle with its own colour, size over life, fade,
// gravity and drag. Emitters:
//   - wheels: icing-sugar dust and sprinkles on the dry plaza and factory candy roads (no wet effects: owner 7:03 PM), gingerbread crumbs and dust on the market cobbles,
//     snow spray on snow roads and the bridge, ice glints and mist on ice
//   - boost (Space / Shift) and Peppermint Turbo: candy flames and sparkles from the exhausts
//   - power-ups: a burst of sparkles in the item's colour when used; Float and Shield shimmer while on
//   - impacts: stars for Santa's hit and a popped shield, a candy-and-smoke burst for a flip, a twinkle on a rewind
// Thin ice (the slabs, cracks and water are RushIce.tsx): a splash and ice shards when a patch breaks, a splash when a
// kart sinks, ice chips when it breaks out.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { sampleAt, sectionAt, type RushItem } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { useQuality } from '../../game/quality.ts';
import { groundAt, kartPoses, localKart, rushTrack as track } from './rushClient.ts';

/** Test and perf hook. */
export const rushFx = { alive: 0, add: 0, alpha: 0, emitted: 0 };

// ------------------------------------------------------------------------------------------------ sprite sheet
function spriteSheet(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d')!;
  // cell 0: a soft round puff
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.45, 'rgba(255,255,255,0.75)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  // cell 1: a four-point sparkle with a soft core
  g.save(); g.translate(96, 32);
  const core = g.createRadialGradient(0, 0, 0, 0, 0, 14);
  core.addColorStop(0, 'rgba(255,255,255,1)'); core.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = core; g.fillRect(-16, -16, 32, 32);
  g.fillStyle = 'rgba(255,255,255,0.95)';
  for (let k = 0; k < 4; k++) {
    g.rotate(Math.PI / 2);
    g.beginPath(); g.moveTo(0, -30); g.quadraticCurveTo(2.5, -4, 0, 0); g.quadraticCurveTo(-2.5, -4, 0, -30); g.fill();
  }
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const VERT = /* glsl */ `
  attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aKind;
  varying vec3 vColor; varying float vAlpha; varying float vKind;
  uniform float uScale;
  void main() {
    vColor = aColor; vAlpha = aAlpha; vKind = aKind;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aAlpha <= 0.0 ? 0.0 : min(220.0, aSize * uScale / max(0.5, -mv.z));
  }`;
const FRAG = /* glsl */ `
  uniform sampler2D uMap; uniform float uAdd;
  varying vec3 vColor; varying float vAlpha; varying float vKind;
  void main() {
    vec2 uv = vec2((gl_PointCoord.x + vKind) * 0.5, 1.0 - gl_PointCoord.y);
    float a = texture2D(uMap, uv).a * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = uAdd > 0.5 ? vec4(vColor * a, 1.0) : vec4(vColor, a);
    #include <colorspace_fragment>
  }`;

class Pool {
  readonly points: THREE.Points;
  private readonly n: number;
  private head = 0;
  readonly pos: Float32Array; readonly vel: Float32Array; readonly col: Float32Array;
  readonly size: Float32Array; readonly alpha: Float32Array; readonly kind: Float32Array;
  readonly life: Float32Array; readonly age: Float32Array; readonly s0: Float32Array; readonly s1: Float32Array;
  readonly a0: Float32Array; readonly grav: Float32Array; readonly drag: Float32Array;
  alive = 0;
  constructor(n: number, additive: boolean, map: THREE.Texture, name: string) {
    this.n = n;
    const f = () => new Float32Array(n);
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.col = new Float32Array(n * 3);
    this.size = f(); this.alpha = f(); this.kind = f(); this.life = f(); this.age = f(); this.s0 = f(); this.s1 = f(); this.a0 = f(); this.grav = f(); this.drag = f();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aKind', new THREE.BufferAttribute(this.kind, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uMap: { value: map }, uScale: { value: 400 }, uAdd: { value: additive ? 1 : 0 } },
    });
    this.points = new THREE.Points(g, m);
    this.points.name = name;
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, s0: number, s1: number, life: number, kind: 0 | 1, grav = 0, drag = 1, alpha = 1): void {
    const i = this.head;
    this.head = (this.head + 1) % this.n;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = color.r; this.col[i * 3 + 1] = color.g; this.col[i * 3 + 2] = color.b;
    this.s0[i] = s0; this.s1[i] = s1; this.life[i] = life; this.age[i] = 0; this.kind[i] = kind;
    this.grav[i] = grav; this.drag[i] = drag; this.a0[i] = alpha; this.alpha[i] = alpha; this.size[i] = s0;
    rushFx.emitted++;
  }
  step(dt: number): void {
    let alive = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= this.life[i]) { if (this.alpha[i] !== 0) this.alpha[i] = 0; continue; }
      const a = (this.age[i] += dt);
      const u = Math.min(1, a / this.life[i]);
      const d = Math.exp(-this.drag[i] * dt);
      const j = i * 3;
      this.vel[j] *= d; this.vel[j + 2] *= d; this.vel[j + 1] = this.vel[j + 1] * d - this.grav[i] * dt;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * u;
      this.alpha[i] = u >= 1 ? 0 : this.a0[i] * (u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85);
      alive++;
    }
    this.alive = alive;
    const g = this.points.geometry;
    for (const k of ['position', 'aColor', 'aSize', 'aAlpha', 'aKind']) (g.attributes[k] as THREE.BufferAttribute).needsUpdate = true;
  }
  dispose(): void { this.points.geometry.dispose(); (this.points.material as THREE.Material).dispose(); }
}

// ------------------------------------------------------------------------------------------------ surfaces
type Surface = 'sugar' | 'dirt' | 'snow' | 'ice' | 'water' | 'slush' | 'none';
function surfaceAt(s: number, lat: number): Surface {
  for (const z of track.water) if (s >= z.s0 && s <= z.s1 && lat >= z.lat0 && lat <= z.lat1) return z.deep ? 'water' : 'slush';
  for (const z of track.ice) if (s >= z.s0 && s <= z.s1 && lat >= z.lat0 && lat <= z.lat1) return 'ice';
  const key = sectionAt(track, s).key;
  switch (key) {
    case 'plaza': case 'factory': return 'sugar'; // dry candy road (owner 7:03 PM: "this is not a wet surface")
    case 'market': return 'dirt';
    case 'lake': case 'pursuit': case 'bridge': return 'snow';
    default: return 'none';
  }
}

const ITEM_COLOUR: Record<RushItem, string> = { turbo: '#ff4d6d', float: '#74c0fc', shield: '#63e6be', decoy: '#d9a066', frost: '#a5d8ff', pulse: '#ffd43b' };
const CANDY = ['#ff6b9a', '#ffd43b', '#7ee0c3', '#b9a4ff', '#ff922b', '#ffffff'];

// ------------------------------------------------------------------------------------------------ component
export function RushFx({ room }: { room: TrialRoom }) {
  const quality = useQuality();
  const low = quality === 'low';
  const { camera } = useThree();
  const fx = useMemo(() => {
    const sheet = spriteSheet();
    // decision 069 optimisation: smaller pools (overdraw is what costs on integrated GPUs)
    const add = new Pool(low ? 380 : 950, true, sheet, 'RUSH_FX_GLOW');
    const alpha = new Pool(low ? 420 : 1050, false, sheet, 'RUSH_FX_PUFFS');
    return { add, alpha, sheet };
  }, [low]);
  useEffect(() => () => { fx.add.dispose(); fx.alpha.dispose(); fx.sheet.dispose(); }, [fx]);

  const acc = useRef(new Map<string, number>());
  const feedSeen = useRef(0);
  const tmp = useMemo(() => ({ c: new THREE.Color(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YXZ'), v: new THREE.Vector3(), w: new THREE.Vector3(), m: new THREE.Matrix4() }), []);

  useFrame((_, rawDt) => {
    const dt = Math.min(0.05, rawDt);
    const { add, alpha } = fx;
    const { c, q, e, v, w } = tmp;
    const r = room.round.rush;
    const cam = camera as THREE.PerspectiveCamera;
    const scale = (window.innerHeight * 0.5) / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * 0.012;
    (add.points.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    (alpha.points.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    const rate = low ? 0.5 : 1;

    for (const [id, pose] of kartPoses) {
      if (!pose.visible || !room.players.has(id)) continue;
      const dCam = Math.hypot(pose.x - cam.position.x, pose.z - cam.position.z);
      if (dCam > 70) continue;
      const g = groundAt(`fx:${id}`, pose.x, pose.z);
      e.set(pose.pitch, pose.yaw, pose.roll, 'YXZ'); q.setFromEuler(e);
      const near = dCam < 30 ? 1 : 0.35;
      const flipping = !!r?.flip?.includes(id) || (id === room.id && localKart.flipT >= 0);
      const fxs = r?.fx?.[id] ?? (window as unknown as { __cnFx?: Record<string, string> }).__cnFx?.[id] ?? '';
      // backwards (the kart's +Z), for sprays and exhaust
      const bx = Math.sin(pose.yaw), bz = Math.cos(pose.yaw);
      let a = acc.current.get(id) ?? 0;

      // ---- wheel spray by surface
      const surf = flipping ? 'none' : surfaceAt(g.s, g.lat);
      const sp = pose.speed;
      if (surf !== 'none' && sp > 4 && Math.abs(pose.y - g.y) < 0.4) {
        a += dt * sp * (surf === 'ice' ? 0.9 : surf === 'water' ? 2.2 : 1.6) * rate * near;
        while (a >= 1) {
          a -= 1;
          const side = Math.random() < 0.5 ? -0.72 : 0.72;
          v.set(side, 0.08, 1.05).applyQuaternion(q).add(w.set(pose.x, pose.y, pose.z));
          const out = side * 0.9 + (Math.random() - 0.5) * 1.2, back = 1.2 + sp * 0.12 + Math.random() * 1.5;
          const sx = Math.cos(pose.yaw) * out + bx * back, sz = -Math.sin(pose.yaw) * out + bz * back;
          switch (surf) {
            case 'sugar': // dry candy road: a puff of icing-sugar dust and a few pastel sprinkles
              alpha.emit(v.x, v.y + 0.05, v.z, sx * 0.5, 0.5 + Math.random() * 0.6, sz * 0.5, c.set('#fff4fa'), 0.22, 0.75, 0.5 + Math.random() * 0.2, 0, -0.1, 2.2, 0.3);
              if (Math.random() < 0.3) alpha.emit(v.x, v.y, v.z, sx * 0.7, 1.0 + Math.random() * 1.2, sz * 0.7, c.set(CANDY[Math.floor(Math.random() * CANDY.length)]), 0.06, 0.05, 0.45, 0, 9, 0.8, 1);
              break;
            case 'dirt': // gingerbread crumbs and a little sugar dust
              alpha.emit(v.x, v.y, v.z, sx * 0.8, 1.2 + Math.random() * 1.8, sz * 0.8, c.set(['#a8693a', '#c98a52', '#7a4a28'][Math.floor(Math.random() * 3)]), 0.08, 0.06, 0.5, 0, 9.5, 0.8, 1);
              if (Math.random() < 0.3) alpha.emit(v.x, v.y + 0.1, v.z, sx * 0.3, 0.5, sz * 0.3, c.set('#e9cfae'), 0.3, 1.0, 0.7, 0, -0.2, 2.2, 0.32);
              break;
            case 'snow': // a powdery snow plume
              alpha.emit(v.x, v.y + 0.05, v.z, sx * 0.7, 1.0 + Math.random() * 1.6, sz * 0.7, c.set('#ffffff'), 0.16, 0.5, 0.55 + Math.random() * 0.3, 0, 2.5, 1.6, 0.8);
              break;
            case 'water': // decision 084: a spray of droplets off the wheels and a fine mist
              for (let d = 0; d < 3; d++) alpha.emit(v.x, v.y + 0.05, v.z, sx * (0.6 + Math.random() * 0.5), 1.8 + Math.random() * 2.4, sz * (0.6 + Math.random() * 0.5), c.set(d ? '#d6ecf7' : '#a9cbe0'), 0.07, 0.05, 0.5 + Math.random() * 0.2, 0, 11, 0.6, 0.85);
              if (Math.random() < 0.45) alpha.emit(v.x, v.y + 0.1, v.z, sx * 0.35, 0.7, sz * 0.35, c.set('#eef6fb'), 0.3, 1.1, 0.6, 0, -0.2, 2.2, 0.35);
              break;
            case 'slush': // grey-white clumps of wet snow
              alpha.emit(v.x, v.y + 0.05, v.z, sx * 0.7, 1.4 + Math.random() * 1.6, sz * 0.7, c.set(Math.random() < 0.5 ? '#dfe7ee' : '#b9c6d2'), 0.11, 0.08, 0.5, 0, 10, 0.9, 1);
              if (Math.random() < 0.3) alpha.emit(v.x, v.y + 0.05, v.z, sx * 0.4, 1.0, sz * 0.4, c.set('#cfe2ef'), 0.06, 0.04, 0.4, 0, 11, 0.7, 0.8);
              break;
            case 'ice': // glints and a thin frost mist
              add.emit(v.x, v.y + 0.05, v.z, sx * 0.4, 0.6 + Math.random(), sz * 0.4, c.set('#bfe6ff'), 0.12, 0.02, 0.35, 1, 2, 1.5, 0.9);
              if (Math.random() < 0.4) alpha.emit(v.x, v.y + 0.05, v.z, sx * 0.3, 0.4, sz * 0.3, c.set('#e7f5ff'), 0.25, 0.8, 0.6, 0, 0, 2, 0.3);
              break;
          }
        }
      }
      acc.current.set(id, a);

      // ---- boost and Peppermint Turbo: candy flames and sparkles from the two exhausts
      const boosting = fxs.includes('T') || (id === room.id && localKart.boostFx > 0);
      if (boosting && !flipping) {
        const n = Math.max(1, Math.round((low ? 2 : 4) * near * (dt / 0.016)));
        for (let i = 0; i < n; i++) {
          const side = i % 2 ? 0.22 : -0.22;
          v.set(side, 0.52, 1.42).applyQuaternion(q).add(w.set(pose.x, pose.y, pose.z));
          const jitter = () => (Math.random() - 0.5) * 0.8;
          const tone = Math.random();
          add.emit(v.x, v.y, v.z, bx * (3 + Math.random() * 2) + jitter(), 0.4 + Math.random() * 0.6, bz * (3 + Math.random() * 2) + jitter(),
            c.set(tone < 0.4 ? '#ffe066' : tone < 0.75 ? '#ff922b' : '#ff4d8d'), 0.46, 0.08, 0.28 + Math.random() * 0.12, 0, -1.5, 2.5, 0.95);
          if (Math.random() < 0.25) add.emit(v.x, v.y, v.z, bx * 2 + jitter() * 2, 0.8 + Math.random(), bz * 2 + jitter() * 2, c.set(CANDY[Math.floor(Math.random() * CANDY.length)]), 0.18, 0.04, 0.5, 1, 1.5, 1.2, 1);
        }
        if (id === room.id && Math.random() < 0.6 * rate) {
          // speed streaks round your own kart: thin bright motes rushing past the camera
          const ang = Math.random() * Math.PI * 2, rr = 1.6 + Math.random() * 1.6;
          v.set(Math.cos(ang) * rr, 1 + Math.sin(ang) * rr * 0.6, -3 - Math.random() * 3).applyQuaternion(q).add(w.set(pose.x, pose.y, pose.z));
          add.emit(v.x, v.y, v.z, bx * 26, 0, bz * 26, c.set('#e7f5ff'), 0.07, 0.04, 0.35, 0, 0, 0, 0.6);
        }
      }
      // ---- decision 084: spinning out on an Icicle Path: shards of ice and frost thrown off the whirling kart
      if (id === room.id && localKart.spinOutFx > 0 && Math.random() < 0.8 * rate) {
        const ang = Math.random() * Math.PI * 2;
        add.emit(pose.x + Math.cos(ang) * 1.1, pose.y + 0.3, pose.z + Math.sin(ang) * 1.1, Math.cos(ang) * 4, 1.5 + Math.random() * 2, Math.sin(ang) * 4, c.set(Math.random() < 0.5 ? '#d0ebff' : '#ffffff'), 0.16, 0.03, 0.5, 1, 8, 0.8, 1);
        if (Math.random() < 0.4) alpha.emit(pose.x, pose.y + 0.2, pose.z, Math.cos(ang) * 1.5, 0.6, Math.sin(ang) * 1.5, c.set('#e7f5ff'), 0.4, 1.2, 0.6, 0, 0, 2, 0.4);
      }
      // ---- Snowglobe Float and Bubble Shield shimmer
      if (fxs.includes('F') && Math.random() < 0.5 * rate) {
        const ang = Math.random() * Math.PI * 2;
        add.emit(pose.x + Math.cos(ang) * 1.8, pose.y + 0.4 + Math.random() * 1.6, pose.z + Math.sin(ang) * 1.8, 0, 0.6, 0, c.set('#d0ebff'), 0.2, 0.02, 0.8, 1, -0.3, 0.5, 0.9);
      }
      if (fxs.includes('S') && Math.random() < 0.35 * rate) {
        const ang = Math.random() * Math.PI * 2, el = (Math.random() - 0.3) * 1.4;
        add.emit(pose.x + Math.cos(ang) * 1.6, pose.y + 0.9 + el, pose.z + Math.sin(ang) * 1.6, 0, 0.3, 0, c.set('#96f2d7'), 0.16, 0.02, 0.6, 1, 0, 0.5, 0.9);
      }
    }

    // ---- one-off bursts from the race feed
    for (const ev of room.rushFeed) {
      if (ev.n <= feedSeen.current) continue;
      feedSeen.current = ev.n;
      if (ev.kind === 'iceBreak' || ev.kind === 'iceFreeze') {
        const z = track.ice[(ev as { z: number }).z];
        if (!z) continue;
        const breaking = ev.kind === 'iceBreak';
        for (let i = 0; i < Math.round((breaking ? 90 : 40) * rate); i++) {
          const s = z.s0 + Math.random() * (z.s1 - z.s0), lat = z.lat0 + Math.random() * (z.lat1 - z.lat0);
          const p = sampleAt(track, s), x = p.x + p.lx * lat, zz = p.z + p.lz * lat;
          if (breaking) {
            if (i % 3) add.emit(x, p.y + 0.2, zz, (Math.random() - 0.5) * 3, 2 + Math.random() * 4, (Math.random() - 0.5) * 3, c.set(i % 2 ? '#d0ebff' : '#ffffff'), 0.24, 0.05, 0.8 + Math.random() * 0.4, 1, 9, 0.6, 1);
            else alpha.emit(x, p.y + 0.15, zz, (Math.random() - 0.5) * 1.5, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 1.5, c.set('#e7f5ff'), 0.6, 1.4, 0.9 + Math.random() * 0.5, 0, 4, 1.4, 1);
          } else add.emit(x, p.y + 0.15, zz, 0, 0.6 + Math.random(), 0, c.set('#e7f5ff'), 0.16, 0.02, 0.9, 1, -0.2, 1, 1);
        }
        continue;
      }
      const pose = 'id' in ev ? kartPoses.get(ev.id as string) : undefined;
      if (!pose) continue;
      const burst = (n: number, cols: string[], speed: number, up: number, kind: 0 | 1, size: number, life: number, grav: number, pool = add) => {
        for (let i = 0; i < Math.round(n * rate); i++) {
          const ang = Math.random() * Math.PI * 2, el = Math.random();
          pool.emit(pose.x, pose.y + 0.9, pose.z, Math.cos(ang) * speed * (0.4 + el), up * (0.3 + Math.random()), Math.sin(ang) * speed * (0.4 + el), c.set(cols[i % cols.length]), size, size * 0.2, life * (0.7 + Math.random() * 0.6), kind, grav, 1.6, 1);
        }
      };
      switch (ev.kind) {
        case 'use': {
          const col = ITEM_COLOUR[(ev as { item: RushItem }).item] ?? '#ffffff';
          burst(36, [col, '#ffffff', col], 6, 4, 1, 0.32, 0.7, 3);
          burst(14, [col], 3, 1.5, 0, 0.8, 0.5, 0);
          break;
        }
        case 'item': burst(30, CANDY, 5, 5, 1, 0.26, 0.8, 6); break;
        case 'santa': case 'shield': burst(26, ['#ffe066', '#ffffff', '#ffd43b'], 7, 5, 1, 0.42, 0.7, 4); break;
        case 'flip':
          burst(30, CANDY, 6, 6, 1, 0.3, 0.9, 7);
          burst(12, ['#f1f3f5', '#dee2e6'], 2.5, 1.5, 0, 1.2, 1.1, -0.4, alpha);
          break;
        case 'rewind': burst(24, ['#a5d8ff', '#ffffff', '#ffe066'], 3, 3, 1, 0.3, 0.9, -0.5); break;
        case 'bump': burst(8, ['#ffffff', '#ffe066'], 4, 2, 1, 0.22, 0.35, 2); break;
        case 'finish': burst(60, CANDY, 8, 8, 1, 0.34, 1.4, 5); break;
        case 'sink': // a splash of icy water
          burst(40, ['#a5d8ff', '#e7f5ff', '#ffffff'], 3.5, 6, 1, 0.22, 0.8, 11);
          burst(10, ['#e7f5ff'], 1.6, 1.2, 0, 1.1, 1.0, -0.3, alpha);
          break;
        case 'thaw': // breaking out of the ice
          burst(34, ['#d0ebff', '#ffffff', '#74c0fc'], 6, 5, 1, 0.3, 0.8, 9);
          break;
      }
    }

    add.step(dt); alpha.step(dt);
    rushFx.add = add.alive; rushFx.alpha = alpha.alive; rushFx.alive = add.alive + alpha.alive;
  });

  return <>
    <primitive object={fx.alpha.points} />
    <primitive object={fx.add.points} />
  </>;
}

