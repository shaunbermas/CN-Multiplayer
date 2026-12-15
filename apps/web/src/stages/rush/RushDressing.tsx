// Christmas Rush (Stage 03, Phase 02): the dressing of the seven areas (reference pack: environment kit and area
// sheets), placed from the same course the room simulates. Static, never on the racing line (only the layout props
// in track.ts collide). Built from the low-poly kit (rushKit.ts): ONE lit mesh and ONE glowing mesh for the whole
// course, so the scenery costs two draw calls whatever is in it; Low quality drops about half of the small details.
//   1 Jingle Bell Plaza        candy-cane start arch with lights, the big tree's baubles and star, gift piles, a lit
//                              village round the plaza, lamp posts
//   2 Gingerbread Market       gingerbread houses with icing and gumdrops, candy stalls with striped awnings,
//                              peppermint signs, slalom poles (track props), gifts
//   3 Peppermint Bridge        snowy canyon (rock walls, drifts), hazard chevrons before each gap, the ramp kicker
//   4 North Pole Roller Coaster  steel rails, lift chain, station canopy, braced supports, the striped tunnel
//   5 Frozen Lake              snowbanks for the pop-up snowmen, ice cracks, frozen reeds, lanterns
//   6 Santa's Reindeer Pursuit  lane dashes in the charge zones, sleigh warning signs, snowy fences
//   7 Toy Factory Finish       the workshop hall (walls, roof beams, windows, wall gears), boost-ramp chevrons, a
//                              giant candy-cane finish arch with a FINISH banner
// Plus string lights along every barrier: the course reads at night like a Christmas evening.
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { rng, sampleAt, type TrackSample } from '@cn-trials/shared';
import { useQuality } from '../../game/quality.ts';
import { Kit, candyPost, kitGlow, kitLit, peppermint } from './rushKit.ts';
import { rushObstacles, rushTrack as track } from './rushClient.ts';

const BULBS = ['#ff4d4d', '#ffd43b', '#51cf66', '#4dabf7', '#ff922b', '#f783ac'];

/** A point at distance s, `lat` to the left, `up` above the road. */
function P(s: number, lat: number): TrackSample & { px: number; pz: number } {
  const p = sampleAt(track, s);
  return { ...p, px: p.x + p.lx * lat, pz: p.z + p.lz * lat };
}

/** Is a point clear of every part of the road (by margin metres)? Scenery never stands on a road. */
function clearOfRoad(x: number, z: number, margin: number): boolean {
  for (let i = 0; i < track.samples.length; i += 2) {
    const p = track.samples[i];
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.half + margin) return false;
  }
  return true;
}

function banner(text: string, bg: string, fg: string): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
  let size = 84;
  g.font = `bold ${size}px Anton, Impact, sans-serif`;
  while (g.measureText(text).width > 470 && size > 30) { size -= 4; g.font = `bold ${size}px Anton, Impact, sans-serif`; }
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // two single-sided faces back to back, so the words read the right way round from both sides of the arch
  const geo = new THREE.PlaneGeometry(1, 0.25);
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide, toneMapped: false });
  const m = new THREE.Mesh(geo, mat);
  const back = new THREE.Mesh(geo, mat);
  back.rotation.y = Math.PI;
  m.add(back);
  m.name = `RUSH_BANNER_${text}`;
  return m;
}

/** A candy-cane arch over the road at distance s, with bulbs. Returns the arch height. */
function candyArch(k: Kit, gl: Kit, s: number, h: number, extra = 1.2): number {
  const p = sampleAt(track, s);
  const w = p.half + extra;
  for (const side of [1, -1]) {
    const x = p.x + p.lx * side * w, z = p.z + p.lz * side * w;
    candyPost(k, x, p.y, z, h, 0.45, '#e8364a', '#fff8f0', 10);
    k.add('ball', '#e8364a', x, p.y + h + 0.1, z, 0.55, 0.55, 0.55);
    k.add('cone', '#2b8a3e', x, p.y + 0.6, z, 0.9, 1.2, 0.9); // a wreath-green base
    k.add('ring', '#2b8a3e', x - p.tx * 0.5, p.y + h * 0.55, z - p.tz * 0.5, 0.7, 0.7, 0.9, p.yaw); // a wreath on each post
    gl.add('ball', '#ff4d4d', x - p.tx * 0.55, p.y + h * 0.55 - 0.7, z - p.tz * 0.55, 0.14, 0.14, 0.14);
  }
  // the top: a row of striped blocks across the road, bulbs under it
  const n = Math.ceil((w * 2) / 1.1);
  for (let i = 0; i < n; i++) {
    const o = -w + (i + 0.5) * ((w * 2) / n);
    const lift = Math.sin(((i + 0.5) / n) * Math.PI) * 1.4;
    k.add('box', i % 2 ? '#e8364a' : '#fff8f0', p.x + p.lx * o, p.y + h + lift, p.z + p.lz * o, 1.15, 0.7, 0.7, p.yaw + Math.PI / 2);
    gl.add('gem', BULBS[i % BULBS.length], p.x + p.lx * o, p.y + h + lift - 0.5, p.z + p.lz * o, 0.16, 0.2, 0.16);
    // golden jingle bells hanging under every other block
    if (i % 2 === 0) { k.add('box', '#5c3a1e', p.x + p.lx * o, p.y + h + lift - 0.7, p.z + p.lz * o, 0.03, 0.5, 0.03); k.add('cone', '#f2c94c', p.x + p.lx * o, p.y + h + lift - 1.05, p.z + p.lz * o, 0.22, 0.3, 0.22); }
  }
  return h;
}

function house(k: Kit, gl: Kit, x: number, z: number, yaw: number, w: number, d: number, h: number, body: string, roof: string, r: () => number, icing = false) {
  k.add('box', body, x, h / 2, z, w, h, d, yaw);
  k.add('cone4', roof, x, h + h * 0.35, z, Math.max(w, d) * 0.78, h * 0.7, Math.max(w, d) * 0.78, yaw + Math.PI / 4);
  // snow on the roof and a chimney
  k.add('cone4', '#fbfdff', x, h + h * 0.62, z, Math.max(w, d) * 0.36, h * 0.22, Math.max(w, d) * 0.36, yaw + Math.PI / 4);
  k.local('box', icing ? '#8a4b2a' : '#9c3b30', x, h + h * 0.35, z, yaw, w * 0.25, 0, d * 0.15, 0.6, h * 0.6, 0.6);
  if (icing) {
    // gingerbread facade: piped icing along the eaves (scallops), round the corners, gumdrops on the ridge, a candy
    // cane door frame, a peppermint over the door and frosted, glowing windows with icing crosses
    k.add('box', '#fff8f0', x, h + 0.06, z, w + 0.25, 0.16, d + 0.25, yaw);
    const nS = Math.max(4, Math.round(w / 0.55));
    for (let i = 0; i < nS; i++) k.local('ball', '#fff8f0', x, h - 0.08, z, yaw, -w / 2 + (i + 0.5) * (w / nS), 0, -d / 2 - 0.06, 0.2, 0.16, 0.1);
    for (const cx of [-w / 2, w / 2]) k.local('box', '#fff8f0', x, h / 2, z, yaw, cx, 0, -d / 2, 0.14, h, 0.14);
    for (let i = 0; i < 3; i++) k.local('ball', BULBS[(i * 2 + 1) % BULBS.length], x, h + h * 0.62, z, yaw, -w * 0.25 + i * w * 0.25, 0, 0, 0.24, 0.2, 0.24);
    candyPost(k, x + Math.cos(yaw) * -0.62 - Math.sin(yaw) * (-d / 2 - 0.08), 0, z - Math.sin(yaw) * -0.62 - Math.cos(yaw) * (-d / 2 - 0.08), 2.1, 0.09, '#e8364a', '#fff8f0', 6);
    candyPost(k, x + Math.cos(yaw) * 0.62 - Math.sin(yaw) * (-d / 2 - 0.08), 0, z - Math.sin(yaw) * 0.62 - Math.cos(yaw) * (-d / 2 - 0.08), 2.1, 0.09, '#e8364a', '#fff8f0', 6);
    k.local(peppermint(), '', x, 2.45, z, yaw, 0, 0, -d / 2 - 0.08, 0.38, 0.06, 0.38, 0, Math.PI / 2, 0);
  }
  // a door and lit windows (warm glow) on the side facing the road
  k.local('box', icing ? '#e8364a' : '#5c3a1e', x, 0.9, z, yaw, 0, 0, -d / 2 - 0.02, 0.9, 1.8, 0.08);
  for (const sx of [-w * 0.3, w * 0.3]) {
    gl.local('box', r() < 0.8 ? '#ffd8a8' : '#ffe066', x, h * 0.62, z, yaw, sx, 0, -d / 2 - 0.03, 0.7, 0.7, 0.05);
    k.local('box', icing ? '#fff8f0' : '#f1f3f5', x, h * 0.62, z, yaw, sx, 0, -d / 2 - 0.06, 0.08, 0.78, 0.05);
    k.local('box', icing ? '#fff8f0' : '#f1f3f5', x, h * 0.62, z, yaw, sx, 0, -d / 2 - 0.06, 0.78, 0.08, 0.05);
    k.local('box', '#fbfdff', x, h * 0.62 - 0.42, z, yaw, sx, 0, -d / 2 - 0.12, 0.9, 0.1, 0.18); // snowy sill
  }
}

/** A big tiered Christmas tree (plaza centrepiece): five snowy tiers, a gold garland spiral, baubles, a star. */
function grandTree(k: Kit, gl: Kit, x: number, z: number, H: number, R: number, low: boolean, r: () => number) {
  k.add('cyl', '#5c3a1e', x, 0.6, z, R * 0.12, 1.2, R * 0.12);
  k.add('cyl', '#c92a2a', x, 0.12, z, R * 0.55, 0.24, R * 0.55); // tree skirt
  k.add('cyl', '#fff8f0', x, 0.26, z, R * 0.57, 0.05, R * 0.57);
  const tiers = 5;
  for (let i = 0; i < tiers; i++) {
    const u = i / tiers, y0 = 1 + u * (H - 2.2), th = (H - 1) / tiers * 1.45, rad = R * (1 - u * 0.78);
    k.add('cone', i % 2 ? '#1f6b3a' : '#237a43', x, y0 + th / 2, z, rad, th, rad, i * 0.4);
    k.add('cone', '#f3f8ff', x, y0 + th * 0.62, z, rad * 0.55, th * 0.08, rad * 0.55, i * 0.4); // snow on the boughs
  }
  // garland: a gold spiral of beads round the tree
  const turns = 4, beads = low ? 60 : 120;
  for (let i = 0; i < beads; i++) {
    const u = i / beads, a = u * turns * Math.PI * 2, y = 1.3 + u * (H - 2.6), rad = R * (1 - (y - 1) / (H - 1) * 0.82) + 0.12;
    gl.add('ball', i % 6 === 0 ? '#ffffff' : '#ffd43b', x + Math.cos(a) * rad, y, z + Math.sin(a) * rad, 0.12, 0.12, 0.12);
  }
  // baubles: glossy (lit) and glowing ones
  for (let i = 0; i < (low ? 30 : 60); i++) {
    const y = 1.4 + r() * (H - 3), rad = R * (1 - (y - 1) / (H - 1) * 0.8) + 0.05, a = r() * 6.28;
    const kit = i % 3 === 0 ? gl : k;
    kit.add('ball', BULBS[i % BULBS.length], x + Math.cos(a) * rad, y, z + Math.sin(a) * rad, 0.26, 0.26, 0.26);
  }
  gl.add('gem', '#ffe066', x, H + 0.5, z, 0.9, 1.2, 0.35);
  gl.add('gem', '#fff3bf', x, H + 0.5, z, 0.5, 0.7, 0.4, Math.PI / 4);
}

/** A string of bulbs sagging between two points (festive lights over the road). */
function garland(gl: Kit, k: Kit, a: [number, number, number], b: [number, number, number], sag: number, n: number, phase = 0) {
  for (let i = 0; i <= n; i++) {
    const u = i / n, y = a[1] + (b[1] - a[1]) * u - Math.sin(u * Math.PI) * sag;
    const x = a[0] + (b[0] - a[0]) * u, z = a[2] + (b[2] - a[2]) * u;
    gl.add('gem', BULBS[(i + phase) % BULBS.length], x, y - 0.18, z, 0.16, 0.22, 0.16);
    if (i < n) {
      const u2 = (i + 1) / n, y2 = a[1] + (b[1] - a[1]) * u2 - Math.sin(u2 * Math.PI) * sag;
      const x2 = a[0] + (b[0] - a[0]) * u2, z2 = a[2] + (b[2] - a[2]) * u2;
      const len = Math.hypot(x2 - x, y2 - y, z2 - z);
      k.add('box', '#2b2f36', (x + x2) / 2, (y + y2) / 2, (z + z2) / 2, 0.03, 0.03, len, Math.atan2(x2 - x, z2 - z), -Math.atan2(y2 - y, Math.hypot(x2 - x, z2 - z)));
    }
  }
}

/** A giant lollipop: a striped stick and a peppermint swirl disc facing `yaw`. */
function lollipop(k: Kit, x: number, z: number, h: number, rad: number, yaw: number) {
  k.add('cyl', '#fff8f0', x, h / 2, z, 0.12, h, 0.12);
  k.add(peppermint(), '', x, h + rad * 0.9, z, rad, 0.22, rad, yaw, Math.PI / 2, 0);
}

function gifts(k: Kit, x: number, y: number, z: number, n: number, r: () => number) {
  for (let i = 0; i < n; i++) {
    const a = r() * 6.28, d = r() * 1.6, sz = 0.5 + r() * 0.6;
    const gx = x + Math.cos(a) * d, gz = z + Math.sin(a) * d;
    const col = ['#e8364a', '#2f9e44', '#4dabf7', '#ae3ec9', '#ffd43b', '#fff8f0'][Math.floor(r() * 6)];
    k.add('box', col, gx, y + sz / 2, gz, sz, sz, sz, a);
    k.add('box', col === '#ffd43b' ? '#e8364a' : '#ffd43b', gx, y + sz / 2, gz, sz * 0.2, sz * 1.02, sz * 1.02, a);
  }
}

function buildDressing(low: boolean): { lit: THREE.Mesh; glow: THREE.Mesh; banners: THREE.Mesh[]; shapes: number } {
  const k = new Kit({ ao: true }), gl = new Kit();
  const r = rng(0xc4a57);
  const [pz, m, b, c, lk, pu, f] = track.sections.map((x) => x.from);
  const banners: THREE.Mesh[] = [];

  // ---- string lights along every walled edge, and lamp posts
  const every = low ? 5 : 3;
  for (let s = 2; s < track.length - 2; s += every) {
    const p = sampleAt(track, s);
    if (p.edge === 'open') continue;
    const i = Math.floor(s / every);
    for (const side of [1, -1]) gl.add('gem', BULBS[(i + (side > 0 ? 0 : 3)) % BULBS.length], p.x + p.lx * side * (p.half + 0.17), p.y + 1.05, p.z + p.lz * side * (p.half + 0.17), 0.17, 0.22, 0.17);
  }
  for (let s = 20; s < track.length; s += low ? 60 : 36) {
    const p = sampleAt(track, s);
    if (p.edge === 'open' || p.sec === 3) continue;
    const side = Math.floor(s / 36) % 2 ? 1 : -1;
    const x = p.x + p.lx * side * (p.half + 1.4), z = p.z + p.lz * side * (p.half + 1.4);
    k.add('cyl', '#2b2f36', x, p.y + 2.2, z, 0.1, 4.4, 0.1);
    k.add('box', '#2b2f36', x - p.lx * side * 0.4, p.y + 4.4, z - p.lz * side * 0.4, 0.9, 0.08, 0.08, p.yaw + Math.PI / 2);
    gl.add('ball', '#ffe8b0', x - p.lx * side * 0.8, p.y + 4.2, z - p.lz * side * 0.8, 0.28, 0.28, 0.28);
    k.add('cone', '#e8364a', x, p.y + 3.4, z, 0.3, 0.5, 0.3); // a bow on every lamp
  }

  // ---- checkpoint arches (RushScene draws the posts and beam): a row of bulbs under the beam and a wreath on it
  for (const g of track.checkpoints) {
    if (g.index === 0 || g.index === track.checkpoints.length - 1) continue;
    const p = sampleAt(track, g.s);
    const n = Math.round(p.half * 2);
    for (let i = 0; i <= n; i++) { const o = -p.half - 0.5 + (i / n) * (p.half * 2 + 1); gl.add('gem', BULBS[(i + g.index) % BULBS.length], p.x + p.lx * o, p.y + 3.75, p.z + p.lz * o, 0.14, 0.18, 0.14); }
    k.add('ring', '#2b8a3e', p.x - p.tx * 0.3, p.y + 4.15, p.z - p.tz * 0.3, 0.75, 0.75, 1.4, p.yaw);
    k.add('ball', '#c92a2a', p.x - p.tx * 0.35, p.y + 3.5, p.z - p.tz * 0.35, 0.22, 0.16, 0.12, p.yaw);
    for (const side of [1, -1]) k.add('cone', '#2b8a3e', p.x + p.lx * side * (p.half + 0.6), p.y + 0.5, p.z + p.lz * side * (p.half + 0.6), 0.75, 1, 0.75);
  }

  // ---- 1 · Jingle Bell Plaza
  candyArch(k, gl, track.startS + 1.5, 6.2, 1.6);
  {
    const p = sampleAt(track, track.startS + 1.5);
    const bn = banner('JINGLE BELL RUSH', '#c92a2a', '#fff8f0');
    bn.scale.set(p.half * 1.5, p.half * 1.5, 1); bn.position.set(p.x, p.y + 6.2 + 2.6, p.z); bn.rotation.y = p.yaw;
    banners.push(bn);
  }
  const tree = track.props.find((x) => x.id === 'PLAZA_TREE');
  if (tree) {
    grandTree(k, gl, tree.x, tree.z, 12, tree.r * 1.6, low, r);
    gifts(k, tree.x + 2.9, 0, tree.z, 5, r); gifts(k, tree.x - 2.9, 0, tree.z + 0.5, 5, r); gifts(k, tree.x, 0, tree.z - 2.9, 4, r);
  }
  {
    // festive lights strung across the plaza over the grid, between candy poles on both sides
    for (let i = 0; i < 4; i++) {
      const p = sampleAt(track, track.startS - 8 - i * 14);
      const a = [p.x + p.lx * (p.half + 1.2), p.y + 7.2, p.z + p.lz * (p.half + 1.2)] as [number, number, number];
      const b2 = [p.x - p.lx * (p.half + 1.2), p.y + 7.2, p.z - p.lz * (p.half + 1.2)] as [number, number, number];
      for (const q of [a, b2]) candyPost(k, q[0], p.y, q[2], 7.4, 0.16, '#e8364a', '#fff8f0', 10);
      garland(gl, k, a, b2, 1.4, low ? 14 : 24, i);
    }
    // giant lollipops and peppermint swirls round the plaza
    for (let i = 0; i < 10; i++) {
      const s0 = pz + 12 + i * ((m - pz - 24) / 10);
      const p = sampleAt(track, s0), side = i % 2 ? 1 : -1, off = side * (p.half + 3.5 + (i % 3));
      const x = p.x + p.lx * off, z = p.z + p.lz * off;
      if (clearOfRoad(x, z, 2)) lollipop(k, x, z, 3.2 + (i % 3) * 0.8, 1.1 + (i % 2) * 0.3, p.yaw + Math.PI / 2);
    }
  }
  // the village round the plaza: cottages with lit windows, set back from the road
  for (let s = pz + 10; s < m - 10; s += low ? 26 : 16) {
    const p = sampleAt(track, s);
    for (const side of [1, -1]) {
      const off = side * (p.half + 9 + r() * 10);
      const x = p.x + p.lx * off, z = p.z + p.lz * off;
      if (!clearOfRoad(x, z, 6)) continue;
      house(k, gl, x, z, p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2), 5 + r() * 2, 4.5 + r() * 2, 3.4 + r() * 1.4, ['#e9ecef', '#ffe3e3', '#d3f9d8', '#fff3bf'][Math.floor(r() * 4)], '#c92a2a', r);
      if (r() < 0.5) gifts(k, x + p.lx * -side * 3.5, 0, z + p.lz * -side * 3.5, 3, r);
    }
  }

  // ---- 2 · Gingerbread Market: gingerbread houses, candy stalls, peppermint signs
  for (let s = m + 4; s < b - 4; s += low ? 20 : 12) {
    const p = sampleAt(track, s);
    for (const side of [1, -1]) {
      const stall = p.half + 2.8, far = p.half + 10 + r() * 8;
      const sx = p.x + p.lx * side * stall, sz = p.z + p.lz * side * stall;
      if (clearOfRoad(sx, sz, 1.6) && r() < 0.75) {
        // a candy stall: counter, striped awning, jars of sweets
        const yaw = p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
        k.add('box', '#8b5a2b', sx, 0.55, sz, 2.4, 1.1, 1.2, yaw);
        for (let i = 0; i < 6; i++) k.local('box', i % 2 ? '#e8364a' : '#fff8f0', sx, 2.4, sz, yaw, -1.25 + (i + 0.5) * (2.5 / 6), 0, 0.1, 2.5 / 6, 0.12, 1.7, 0, 0.25);
        for (const px of [-1.1, 1.1]) k.local('cyl', '#fff8f0', sx, 1.2, sz, yaw, px, 0, 0.6, 0.06, 2.4, 0.06);
        for (let i = 0; i < 3; i++) k.local('cyl', ['#f783ac', '#69db7c', '#74c0fc'][i], sx, 1.3, sz, yaw, -0.7 + i * 0.7, 0, -0.2, 0.22, 0.4, 0.22);
        for (const lx of [-1.0, 1.0]) { k.local('cyl', '#fff8f0', sx, 1.55, sz, yaw, lx, 0, -0.35, 0.03, 0.9, 0.03); k.local(peppermint(), '', sx, 2.05, sz, yaw, lx, 0, -0.35, 0.22, 0.06, 0.22, 0, Math.PI / 2, 0); }
        for (let i = 0; i < 5; i++) gl.local('ball', BULBS[(i + 2) % BULBS.length], sx, 2.0 - Math.sin(((i + 0.5) / 5) * Math.PI) * 0.18, sz, yaw, -1.0 + i * 0.5, 0, -0.85, 0.08, 0.08, 0.08);
        gl.local('gem', BULBS[Math.floor(r() * 6)], sx, 2.25, sz, yaw, 0, 0, -0.75, 0.12, 0.16, 0.12);
      }
      const hx = p.x + p.lx * side * far, hz = p.z + p.lz * side * far;
      if (clearOfRoad(hx, hz, 5)) house(k, gl, hx, hz, p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2), 4.5 + r() * 2, 4 + r() * 2, 3.6 + r() * 1.5, ['#a0613a', '#b87445', '#c98c58'][Math.floor(r() * 3)], ['#6b3a1f', '#7a4424', '#d6336c'][Math.floor(r() * 3)], r, true);
    }
    if (Math.floor(s / 12) % 3 === 0) {
      // a big peppermint sign on a post
      const side = Math.floor(s / 36) % 2 ? 1 : -1, off = side * (p.half + 1.8);
      const x = p.x + p.lx * off, z = p.z + p.lz * off;
      if (clearOfRoad(x, z, 1.2)) {
        candyPost(k, x, 0, z, 3, 0.12, '#e8364a', '#fff8f0', 6);
        k.add(peppermint(), '', x, 3.7, z, 0.95, 0.18, 0.95, p.yaw, Math.PI / 2, 0);
      }
    }
  }
  // slalom poles: candy canes (track props, they collide)
  for (const pr of track.props) if (pr.kind === 'pole') { candyPost(k, pr.x, 0, pr.z, 2.6, pr.r, '#e8364a', '#fff8f0', 8); k.add('ball', '#e8364a', pr.x, 2.7, pr.z, 0.42, 0.42, 0.42); gl.add('gem', '#ffd43b', pr.x, 3.25, pr.z, 0.18, 0.24, 0.18); }

  // ---- 3 · Peppermint Bridge: canyon rocks and drifts, warning chevrons before the gaps, the ramp kicker
  for (let s = b + 20; s < c - 16; s += low ? 9 : 5) {
    const p = sampleAt(track, s);
    for (const side of [1, -1]) {
      const off = side * (p.half + 9 + r() * 16);
      const x = p.x + p.lx * off, z = p.z + p.lz * off;
      if (!clearOfRoad(x, z, 4)) continue;
      const sz = 1.2 + r() * 2.2; // low rocks: the deck stands 7 m over the canyon floor
      k.add('rock', r() < 0.5 ? '#8fa3b8' : '#a9bccf', x, sz * 0.15, z, sz, sz * (0.6 + r() * 0.5), sz, r() * 6);
      k.add('dome', '#f8fbff', x, sz * 0.55, z, sz * 0.7, sz * 0.22, sz * 0.7);
    }
  }
  {
    // the canyon: snowy cliff walls either side, falling away under the deck, and pines on the rims
    for (let s = b + 10; s < c - 6; s += low ? 10 : 6) {
      const p = sampleAt(track, s);
      for (const side of [1, -1]) {
        const off = side * (p.half + 26 + r() * 6);
        const x = p.x + p.lx * off, z = p.z + p.lz * off;
        if (!clearOfRoad(x, z, 14)) continue;
        const hgt = 7 + r() * 5;
        k.add('rock', ['#7d8fa6', '#8ea0b6', '#6f8199'][Math.floor(r() * 3)], x, hgt * 0.4, z, 6 + r() * 3, hgt, 6 + r() * 3, r() * 6);
        k.add('dome', '#f5f9ff', x, hgt * 0.82, z, 5.2, 1.6, 5.2, r() * 6);
        if (r() < 0.5) k.add('cone', '#1f6b3a', x + p.lx * side * 3, hgt + 1.6, z + p.lz * side * 3, 1.3, 4, 1.3);
      }
      // candy lamp posts on the deck's barriers, every 24 m
      if (Math.floor(s / 6) % 4 === 0 && p.edge !== 'open') for (const side of [1, -1]) {
        const x = p.x + p.lx * side * (p.half + 0.2), z = p.z + p.lz * side * (p.half + 0.2);
        candyPost(k, x, p.y + 0.9, z, 2.4, 0.09, '#e8364a', '#fff8f0', 6);
        gl.add('ball', '#ffe8b0', x, p.y + 3.45, z, 0.22, 0.22, 0.22);
      }
    }
  }
  for (const g of track.gaps) {
    // a glowing amber lip on both sides of each gap, so the hole reads from a distance
    for (const s0 of [g.s0, g.s1]) {
      const lat0 = Math.max(g.lat0, -6), lat1 = Math.min(g.lat1, 6);
      const p = P(s0, (lat0 + lat1) / 2);
      gl.add('box', '#ffa94d', p.px, p.y + 0.06, p.pz, Math.max(0.5, lat1 - lat0), 0.06, 0.18, p.yaw);
    }
    // black and yellow chevrons on the deck before each gap, and a dark hole edge
    for (let i = 1; i <= 3; i++) {
      const s = g.s0 - i * 1.6;
      for (let lat = Math.max(g.lat0, -4) + 0.5; lat < Math.min(g.lat1, 4); lat += 1.2) {
        const p = P(s, lat);
        k.add('box', i % 2 ? '#ffd43b' : '#1b1b1f', p.px, p.y + 0.05, p.pz, 1.0, 0.04, 0.5, p.yaw);
      }
    }
    if (g.ramp) {
      // the kicker ramp before the gap
      const j = track.jumps.find((x) => x.s < g.s0 && x.s + x.len > g.s0);
      if (j) for (let i = 0; i < 6; i++) { const p = P(g.s0 - 6 + i, 0); k.add('box', i % 2 ? '#e8364a' : '#fff8f0', p.px, p.y + 0.1 + i * 0.12, p.pz, p.half * 2 - 1.4, 0.2 + i * 0.24, 1.05, p.yaw); }
    }
  }

  // ---- 4 · North Pole Roller Coaster: rails, sleepers, lift chain, station canopy, tunnel
  const C = track.coaster;
  for (let s = C.from - 30; s < C.to + 4; s += 2) {
    const p = sampleAt(track, s);
    for (const side of [1, -1]) k.add('box', '#c0c4ca', p.x + p.lx * side * 1.6, p.y + 0.12, p.z + p.lz * side * 1.6, 0.18, 0.16, 2.05, p.yaw);
    // running lights along both sides of the coaster (the ride reads as a ribbon of light)
    if (s >= C.from && Math.floor(s / 2) % 2 === 0) for (const side of [1, -1]) gl.add('ball', BULBS[(Math.floor(s / 4) + (side > 0 ? 0 : 3)) % BULBS.length], p.x + p.lx * side * (p.half + 0.15), p.y + 0.95, p.z + p.lz * side * (p.half + 0.15), 0.13, 0.13, 0.13);
    if (s >= C.from) k.add('box', '#5c3a1e', p.x, p.y + 0.05, p.z, 4, 0.08, 0.35, p.yaw);
    const part = C.parts.find((x) => s >= x.from && s < x.to);
    if (part?.key === 'lift') k.add('box', '#343a40', p.x, p.y + 0.1, p.z, 0.4, 0.1, 1.6, p.yaw);
    if (part?.key === 'tunnel' || (part?.key === 'turn' && s > part.to - 6)) {
      // the tunnel: a striped half pipe over the track, lights inside
      const n = 10, rad = p.half + 1.2;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI; // round the arch from the right wall over the roof to the left wall
        k.local('box', Math.floor(s / 2) % 2 ? '#2b8a3e' : '#fff8f0', p.x, p.y, p.z, p.yaw, Math.cos(a) * rad, Math.sin(a) * rad, 0, (Math.PI * rad) / n + 0.15, 0.4, 2.1, 0, 0, a + Math.PI / 2);
      }
      if (Math.floor(s / 2) % 3 === 0) gl.add('gem', BULBS[Math.floor(s / 6) % 6], p.x, p.y + rad - 0.4, p.z, 0.25, 0.3, 0.25);
      // a ring of light every 8 m inside the tunnel
      if (Math.floor(s / 2) % 4 === 0) for (let i = 1; i < 10; i++) { const a = (i / 10) * Math.PI; gl.local('ball', i % 2 ? '#ffd43b' : '#fff3bf', p.x, p.y, p.z, p.yaw, Math.cos(a) * (rad - 0.35), Math.sin(a) * (rad - 0.35), 0, 0.1, 0.1, 0.1); }
    }
    if (p.y > 2 && Math.floor(s / 2) % 4 === 0) {
      // braced steel supports under the raised rails
      for (const side of [1, -1]) k.add('box', '#c92a2a', p.x + p.lx * side * (p.half - 0.6), p.y / 2, p.z + p.lz * side * (p.half - 0.6), 0.12, Math.hypot(p.y, p.half * 2), 0.12, p.yaw + Math.PI / 2, 0, side * Math.atan2(p.half * 2 - 1.2, p.y));
    }
  }
  {
    // the drop: glowing down-arrows on posts either side at the top, so the plunge is read before it comes
    const drop = C.parts.find((x) => x.key === 'drop');
    if (drop) for (const s0 of [drop.from - 8, drop.from - 2]) {
      const p = sampleAt(track, s0);
      for (const side of [1, -1]) {
        const x = p.x + p.lx * side * (p.half + 1), z = p.z + p.lz * side * (p.half + 1);
        k.add('cyl', '#2b2f36', x, p.y + 1.6, z, 0.07, 3.2, 0.07);
        gl.add('cone4', '#ffd43b', x, p.y + 3.1, z, 0.45, 0.6, 0.1, p.yaw + Math.PI / 4, Math.PI);
      }
    }
  }
  {
    // the station canopy over the approach, with a sign
    const s0 = C.from - 34;
    for (let s = s0; s < C.from - 4; s += 7) { const p = sampleAt(track, s); for (const side of [1, -1]) k.add('cyl', '#e8364a', p.x + p.lx * side * (p.half + 0.8), p.y + 2.2, p.z + p.lz * side * (p.half + 0.8), 0.18, 4.4, 0.18); }
    for (let s = s0; s < C.from - 4; s += 2) { const p = sampleAt(track, s); k.add('box', Math.floor(s / 2) % 2 ? '#e8364a' : '#fff8f0', p.x, p.y + 4.5, p.z, p.half * 2 + 2.4, 0.25, 2.05, p.yaw); }
    const p = sampleAt(track, C.from - 4);
    const bn = banner('NORTH POLE COASTER', '#1864ab', '#ffd43b');
    bn.scale.set(9, 9, 1); bn.position.set(p.x, p.y + 5.9, p.z); bn.rotation.y = p.yaw;
    banners.push(bn);
  }

  // ---- 5 · Frozen Lake: snowbanks (the snowmen pop out of them), cracks on the ice, mounds and crystals, reeds
  for (const o of rushObstacles) if (o.kind === 'snowman') { k.add('dome', '#f8fbff', o.x, o.y - 0.2, o.z, 1.9, 0.9, 1.9); }
  for (const z of track.ice) {
    // soft snow lips along the patch edges (the ice reads as a sunken, polished sheet)
    for (let s = z.s0; s < z.s1; s += 1.6) for (const lat of [z.lat0, z.lat1]) {
      const p = P(s, lat);
      if (Math.abs(lat) > p.half - 0.8) continue;
      k.add('dome', '#f8fbff', p.px, p.y + 0.02, p.pz, 0.55, 0.16, 0.95, p.yaw);
    }
    // frost sparkles on the ice
    if (!low) for (let i = 0; i < 10; i++) { const p = P(z.s0 + r() * (z.s1 - z.s0), z.lat0 + r() * (z.lat1 - z.lat0)); gl.add('gem', '#e7f5ff', p.px, p.y + 0.06, p.pz, 0.06, 0.02, 0.06, r() * 3); }
    for (let i = 0; i < (low ? 4 : 8); i++) {
      const s = z.s0 + r() * (z.s1 - z.s0), lat = z.lat0 + r() * (z.lat1 - z.lat0);
      const p = P(s, lat);
      const len = 1.5 + r() * 3, a = r() * 3.14;
      k.add('box', '#5c8aa8', p.px, p.y + 0.045, p.pz, 0.08, 0.02, len, a);
      k.add('box', '#5c8aa8', p.px + Math.sin(a) * len * 0.4, p.y + 0.045, p.pz + Math.cos(a) * len * 0.4, 0.06, 0.02, len * 0.6, a + 0.7);
    }
  }
  for (const pr of track.props) {
    if (pr.kind === 'mound') { k.add('dome', '#f1f6fb', pr.x, 0, pr.z, pr.r * 1.1, pr.r * 0.75, pr.r * 1.1); k.add('dome', '#ffffff', pr.x + 0.4, pr.r * 0.5, pr.z, pr.r * 0.6, pr.r * 0.35, pr.r * 0.6); }
    if (pr.kind === 'crystal') { k.add('gem', '#a5d8ff', pr.x, pr.r * 1.1, pr.z, pr.r * 0.8, pr.r * 1.6, pr.r * 0.8, r()); k.add('gem', '#d0ebff', pr.x + 0.6, pr.r * 0.6, pr.z - 0.4, pr.r * 0.4, pr.r * 0.9, pr.r * 0.4, r()); gl.add('ball', '#74c0fc', pr.x, 0.2, pr.z, pr.r * 0.5, 0.05, pr.r * 0.5); }
  }
  for (let s = lk; s < pu; s += low ? 14 : 8) {
    const p = sampleAt(track, s);
    for (const side of [1, -1]) {
      const off = side * (p.half + 2.5 + r() * 4);
      const x = p.x + p.lx * off, z = p.z + p.lz * off;
      if (!clearOfRoad(x, z, 1.5)) continue;
      k.add('dome', '#f8fbff', x, 0, z, 2 + r() * 2, 0.8 + r() * 0.6, 2 + r() * 2);
      if (r() < 0.35) { k.add('cyl', '#5c3a1e', x, 0.9, z, 0.07, 1.8, 0.07); gl.add('box', '#ffd8a8', x, 1.9, z, 0.3, 0.4, 0.3); } // a lantern
    }
  }

  // ---- 6 · Santa's Reindeer Pursuit: lane dashes in the charge zones, sleigh warning signs, fences
  for (const zn of track.santaZones) {
    for (let s = zn.s0; s < zn.s1; s += 4) for (const lat of [-2.7, 2.7]) { const p = P(s, lat); k.add('box', '#fff3bf', p.px, p.y + 0.04, p.pz, 0.2, 0.02, 2, p.yaw); }
    const p = sampleAt(track, zn.s0 - 18);
    for (const side of [1, -1]) {
      const x = p.x + p.lx * side * (p.half + 1.4), z = p.z + p.lz * side * (p.half + 1.4);
      k.add('cyl', '#5c3a1e', x, 1.2, z, 0.08, 2.4, 0.08);
      k.add('cone4', '#ffd43b', x, 2.8, z, 0.8, 1.2, 0.12, p.yaw + Math.PI / 4);
      gl.add('ball', '#ff4d4d', x, 3.55, z, 0.16, 0.16, 0.16);
    }
  }
  for (let s = pu; s < f; s += low ? 8 : 5) {
    const p = sampleAt(track, s);
    for (const side of [1, -1]) {
      const x = p.x + p.lx * side * (p.half + 2.2), z = p.z + p.lz * side * (p.half + 2.2);
      if (!clearOfRoad(x, z, 1.2)) continue;
      k.add('box', '#8b5a2b', x, 0.6, z, 0.12, 1.2, 0.12); k.add('box', '#8b5a2b', x, 0.85, z, 0.08, 0.12, 5.1, p.yaw);
      k.add('box', '#ffffff', x, 1.25, z, 0.2, 0.12, 5.1, p.yaw);
    }
  }

  // ---- 7 · Toy Factory Finish: the workshop hall over the road, wall gears, boost-ramp chevrons, the finish arch
  for (let s = f + 2; s < track.finishS - 10; s += 2) {
    const p = sampleAt(track, s);
    for (const side of [1, -1]) {
      const off = side * (p.half + 2.2);
      const x = p.x + p.lx * off, z = p.z + p.lz * off;
      if (!clearOfRoad(x, z, 1.6)) continue;
      k.add('box', Math.floor(s / 6) % 2 ? '#a61e1e' : '#b23a48', x, 4, z, 1.0, 8, 2.05, p.yaw);
      // toward the road from this wall is to the right for the left wall (side 1) and to the left for the right wall
      if (Math.floor(s / 2) % 4 === 0) gl.local('box', '#ffd8a8', x, 4.5, z, p.yaw, side * 0.52, 0, 0, 0.05, 1.6, 1.2);
      if (Math.floor(s / 2) % 9 === 0 && !low) { gl.local('ring', '#ffd43b', x, 6.2, z, p.yaw, side * 0.56, 0, 0, 1.0, 1.0, 1.0, Math.PI / 2, 0, 0); }
      if (Math.floor(s / 2) % 7 === 3) gifts(k, x + p.lx * -side * 1.3, p.y, z + p.lz * -side * 1.3, 3, r);
    }
    if (Math.floor(s / 2) % 5 === 0 && s < track.finishS - 24) k.add('box', '#5c5f66', p.x, 8.2, p.z, p.half * 2 + 6, 0.4, 0.5, p.yaw);
  }
  for (const pad of track.pads) for (let s = pad.s0; s < pad.s1; s += 1.6) {
    const p = sampleAt(track, s);
    for (const lat of [-3.5, 0, 3.5]) {
      const q = P(s, lat);
      gl.add('cone4', '#ffd43b', q.px, p.y + 0.06, q.pz, 0.8, 0.02, 0.6, p.yaw + Math.PI / 4);
    }
  }
  {
    // colourful machinery along the hall: striped pipes over the road, big toy gears on the walls, pistons and
    // stacked toy blocks; candy-coloured, so the last section reads as a toy workshop, not an industrial plant
    const pipeCols = ['#f59f00', '#1c7ed6', '#2f9e44', '#e8364a'];
    for (let i = 0; i < 5; i++) {
      const p = sampleAt(track, f + 20 + i * 38);
      if (p.s > track.finishS - 26) break;
      const col = pipeCols[i % 4];
      k.add('cyl', col, p.x, 7.2, p.z, 0.45, p.half * 2 + 4.4, 0.45, p.yaw, 0, Math.PI / 2); // across the road
      for (const side of [1, -1]) {
        k.add('cyl', '#c0c4ca', p.x + p.lx * side * (p.half + 1.6), 7.2, p.z + p.lz * side * (p.half + 1.6), 0.6, 0.5, 0.6, p.yaw, Math.PI / 2, 0);
        gl.add('ball', i % 2 ? '#69db7c' : '#ff6b6b', p.x + p.lx * side * (p.half + 1.4), 6.4, p.z + p.lz * side * (p.half + 1.4), 0.16, 0.16, 0.16);
      }
    }
    for (let i = 0; i < 6; i++) {
      const p = sampleAt(track, f + 14 + i * 30);
      if (p.s > track.finishS - 20) break;
      const side = i % 2 ? 1 : -1, x = p.x + p.lx * side * (p.half + 1.6), z = p.z + p.lz * side * (p.half + 1.6);
      const col = ['#ffd43b', '#4dabf7', '#ff922b', '#51cf66', '#cc5de8', '#ff6b6b'][i];
      // a big gear (a ring and eight teeth) on the wall, facing the road
      k.local('cyl', col, x, 4.6, z, p.yaw, 0, 0, 0, 1.6, 0.25, 1.6, 0, 0, Math.PI / 2);
      for (let tt = 0; tt < 8; tt++) { const a = (tt / 8) * Math.PI * 2; k.local('box', col, x, 4.6, z, p.yaw, 0, Math.sin(a) * 1.75, Math.cos(a) * 1.75, 0.3, 0.45, 0.45, 0, a); }
      k.local('cyl', '#868e96', x, 4.6, z, p.yaw, 0, 0, 0, 0.45, 0.35, 0.45, 0, 0, Math.PI / 2);
      // toy blocks stacked at the wall foot
      for (let bI = 0; bI < 3; bI++) k.add('box', ['#e8364a', '#4dabf7', '#ffd43b'][(bI + i) % 3], x - p.lx * side * 1.2 + p.tx * (bI - 1) * 0.9, 0.4 + (bI === 1 ? 0.8 : 0), z - p.lz * side * 1.2 + p.tz * (bI - 1) * 0.9, 0.8, 0.8, 0.8, r());
    }
  }
  // the finish: a giant wrapped present gateway (two gift-box towers, a ribbon across, a big bow), checkered banner
  {
    const p = sampleAt(track, track.finishS);
    const w = p.half + 2.2, H = 8.4;
    for (const side of [1, -1]) {
      const x = p.x + p.lx * side * w, z = p.z + p.lz * side * w;
      const col = side > 0 ? '#c92a2a' : '#2b8a3e';
      k.add('box', col, x, H / 2, z, 2.6, H, 2.6, p.yaw);
      k.add('box', '#ffd43b', x, H / 2, z, 0.5, H + 0.05, 2.65, p.yaw); // ribbon round the tower
      k.add('box', '#ffd43b', x, H / 2, z, 2.65, H + 0.05, 0.5, p.yaw);
      for (let i = 0; i < 6; i++) gl.add('ball', BULBS[(i + (side > 0 ? 0 : 3)) % 6], x - p.tx * 1.35, 1 + i * 1.3, z - p.tz * 1.35, 0.14, 0.14, 0.14);
    }
    // the ribbon over the road and the bow
    k.add('box', '#ffd43b', p.x, H + 0.4, p.z, (w + 1.3) * 2, 0.8, 0.9, p.yaw + Math.PI / 2);
    for (const side of [1, -1]) k.add('ball', '#ffd43b', p.x + p.lx * side * 1.2, H + 1.6, p.z + p.lz * side * 1.2, 1.4, 0.9, 0.45, p.yaw + side * 0.5);
    k.add('ball', '#f59f00', p.x, H + 1.3, p.z, 0.6, 0.6, 0.6);
    for (const side of [1, -1]) k.add('box', '#ffd43b', p.x + p.lx * side * 0.7, H - 0.6, p.z + p.lz * side * 0.7, 0.5, 2.0, 0.12, p.yaw, 0, side * 0.35);
    // chasing bulbs along the ribbon
    const n = 22;
    for (let i = 0; i <= n; i++) { const o = -w - 1 + (i / n) * (w + 1) * 2; gl.add('gem', i % 2 ? '#fff3bf' : '#ffd43b', p.x + p.lx * o - p.tx * 0.5, H - 0.05, p.z + p.lz * o - p.tz * 0.5, 0.15, 0.2, 0.15); }
    const bn = banner('FINISH', '#1b1b1f', '#fff8f0');
    bn.scale.set(p.half * 1.3, p.half * 1.3, 1); bn.position.set(p.x, H - 1.6, p.z); bn.rotation.y = p.yaw;
    banners.push(bn);
  }
  // the factory building at the end of the road, beside the plaza
  {
    const e = sampleAt(track, track.length - 2);
    const x = e.x - e.tx * 4, z = e.z - e.tz * 4;
    k.local('box', '#b23a48', x, 0, z, e.yaw, 0, 7, -14, 40, 14, 20);
    k.local('cone4', '#f7f3ee', x, 0, z, e.yaw, 0, 16.5, -14, 28, 5, 14, Math.PI / 4);
    candyPost(k, x - e.lx * 16, 14, z - e.lz * 16, 6, 0.9, '#c0c4ca', '#868e96', 4);
    for (let i = 0; i < 8; i++) gl.local('box', '#ffd8a8', x, 0, z, e.yaw, -15 + i * 4.3, 9, -3.9, 2, 2.4, 0.1);
  }
  const shapes = k.count + gl.count;
  return { lit: k.build('RUSH_DRESSING', kitLit()), glow: gl.build('RUSH_DRESSING_LIGHTS', kitGlow()), banners, shapes };
}

/** Stats for tests and the performance notes. */
export const dressingStats = { shapes: 0, built: false, triangles: 0 };

export function RushDressing() {
  const quality = useQuality();
  const low = quality === 'low';
  const d = useMemo(() => buildDressing(low), [low]);
  useEffect(() => {
    dressingStats.shapes = d.shapes; dressingStats.built = true;
    dressingStats.triangles = Math.round((d.lit.geometry.attributes.position.count + d.glow.geometry.attributes.position.count) / 3);
    return () => {
      for (const m of [d.lit, d.glow, ...d.banners]) { m.geometry.dispose(); const mt = m.material as THREE.MeshBasicMaterial; mt.map?.dispose(); mt.dispose(); }
    };
  }, [d]);
  return <>
    <primitive object={d.lit} />
    <primitive object={d.glow} />
    {d.banners.map((bn) => <primitive key={bn.name} object={bn} />)}
  </>;
}
