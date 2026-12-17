// Christmas Rush (Stage 03, Phase 02): everything on the course that moves or comes and goes. Positions come from the
// same shared functions the room uses (obstacles: a function of race time; Santa, gift boxes, decoys, Frost Trail
// and shields: the room's public race state), so what you see is what the room decides. Low-poly kit meshes, one
// draw call per obstacle or per instanced set; no particles, no physics.
//   obstacles  peppermint barrier, gift cart, jack-in-the-box elves, pop-up snowmen, toy soldiers, swinging candy
//              canes, a spinning gear, falling gift boxes (with a shadow warning), the factory conveyors' chevrons
//   Santa      one original Santa on a sleigh with two reindeer (brown noses), lane warning ribbon, bells
//   power-ups  gift boxes (one mesh, bobbing), Gingerbread Decoys, Frost Trail patches, Bubble Shields, Pulse rings
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { energyShell, flameCone, flameGeometry, shockGeometry, shockwave, speedLines } from './rushFxMaterials.ts';
import { RUSH, obstacleAt, rng, sampleAt, type Obstacle } from '@cn-trials/shared';
import { CANDY, cupcake, gingerbread, lollipop, reindeer } from './RushArt.tsx';
import type { TrialRoom } from '../../net.ts';
import { rushSound } from './rushAudio.ts';
import { RushFx } from './RushFx.tsx';
import { RushIce } from './RushIce.tsx';
import { Kit, candyEnv, candyPost, kitGlow, kitLit, litMaterial } from './rushKit.ts';
import { rushTexture } from './RushArt.tsx';
import frostUrl from '../../../../../blender/exports/stage03/T03_Frost.webp?url';
import { kartPoses, localKart, rushObstacles, rushRaceT, rushTrack as track } from './rushClient.ts';

/** For tests: what is on the course right now. */
/** A few standing ice crystals (stretched, faceted double pyramids) scattered inside a Frost Trail patch. */
function iceShards(r: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rand = rng(7301);
  // decision 086: the Icicle Path, a cluster of sharp icicles jutting out of the ice (spins rivals out)
  for (let i = 0; i < 9; i++) {
    const g = new THREE.ConeGeometry(1, 1, 5, 1);
    const a = rand() * Math.PI * 2, d = r * (0.1 + rand() * 0.6), h = 0.35 + rand() * 0.55;
    g.translate(0, 0.5, 0);
    g.scale(0.07 + rand() * 0.07, h, 0.07 + rand() * 0.07);
    g.rotateZ((rand() - 0.5) * 0.7); g.rotateX((rand() - 0.5) * 0.7);
    g.translate(Math.cos(a) * d, -0.05, Math.sin(a) * d);
    parts.push(g.toNonIndexed());
  }
  const pos: number[] = [];
  for (const p of parts) pos.push(...(p.getAttribute('position').array as Float32Array));
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.computeVertexNormals();
  return out;
}

export const rushLive = { boxes: 0, santa: 'idle', santaVisible: false, warnLane: '', decoys: 0, frost: 0, shields: 0, trails: 0, globes: 0, obstacles: 0, obstaclesOut: 0, flames: 0, speedLines: 0 };


/** Which obstacles wear a different look (by id). */
const OBSTACLE_LOOK: Record<string, 'reindeerCart' | 'stocking' | 'reindeer' | 'gingerbread' | 'sock' | 'cookie' | 'cupcake'> = {
  MARKET_CART: 'reindeerCart', MARKET_ELF_2: 'stocking', LAKE_SNOWMAN_2: 'reindeer', LAKE_SNOWMAN_4: 'reindeer',
  FACTORY_SOLDIER_2: 'gingerbread', FACTORY_CANE_2: 'sock', FACTORY_GEAR: 'cookie', FACTORY_GIFT_2: 'cupcake',
};

/** The alternative looks, in the obstacle's local frame, with the moving part where the original had it. */
function lookModel(o: Obstacle, look: string, lit: THREE.Material): { add: THREE.Object3D[]; part?: THREE.Object3D } | null {
  const k = new Kit({ soft: true });
  const r = rng(o.id.length * 97 + o.id.charCodeAt(o.id.length - 1));
  switch (look) {
    case 'reindeerCart': {
      // a toy reindeer on a wheeled sled with a sack of presents, rolling across the road
      k.add('box', '#e8364a', 0, 0.5, 0, 1.9, 0.3, 2.6); k.add('box', '#ffd43b', 0, 0.68, 0, 1.95, 0.06, 2.65);
      for (const [x, z] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) k.add('cyl', '#fff8f0', x, 0.32, z, 0.32, 0.2, 0.32, 0, 0, Math.PI / 2);
      reindeer(k, 0, -0.2, 0.75, Math.PI / 2);
      k.add('box', '#2f9e44', 0.1, 1.0, 0.95, 0.6, 0.55, 0.6); k.add('box', '#ffd43b', 0.1, 1.0, 0.95, 0.12, 0.57, 0.62);
      const part = k.build('reindeer_cart', lit);
      return { add: [part], part };
    }
    case 'stocking': {
      // a jack-in-the-box with a giant stocking springing out
      const box = new Kit({ soft: true });
      box.add('box', '#2f9e44', 0, 0.45, 0, 1.4, 0.9, 1.4); box.add('box', '#ffd43b', 0, 0.45, 0, 1.45, 0.2, 1.45);
      for (let i = 0; i < 5; i++) k.add('ring', '#c0c4ca', 0, 0.3 + i * 0.16, 0, 0.32, 0.32, 0.32, 0, Math.PI / 2);
      k.add('box', '#e8364a', 0, 1.55, 0, 0.55, 0.9, 0.36); k.add('box', '#e8364a', 0.22, 1.05, 0, 0.95, 0.4, 0.38);
      k.add('box', '#fffdf8', 0, 2.1, 0, 0.66, 0.28, 0.44); k.add('box', '#2f9e44', 0.6, 1.05, 0, 0.22, 0.42, 0.4);
      const part = k.build('stocking', lit);
      return { add: [box.build('box', lit), part], part };
    }
    case 'reindeer': {
      reindeer(k, 0, 0, 1.05, Math.PI);
      const part = k.build('reindeer', lit);
      return { add: [part], part };
    }
    case 'gingerbread': {
      gingerbread(k, 0, 0, 1.15, Math.PI);
      const part = k.build('gingerbread', lit);
      const g = new Kit({ soft: true }); g.add('cyl', '#ff3b3b', 0, 0.05, 0, 1.4, 0.05, 1.4);
      const lamp = g.build('warn', new THREE.MeshBasicMaterial({ color: '#ff3b3b', transparent: true, opacity: 0.6, depthWrite: false }));
      lamp.userData.warn = true;
      return { add: [part, lamp], part };
    }
    case 'sock': {
      // a giant striped Christmas sock swinging from the gantry like the candy cane
      const L = 6.4;
      const gantry = new Kit({ soft: true });
      for (const sx of [-8.6, 8.6]) gantry.add('box', '#5c5f66', sx, 4, 0, 0.5, 8, 0.5);
      gantry.add('box', '#5c5f66', 0, 7.9, 0, 17.7, 0.45, 0.5);
      const pivot = new THREE.Group(); pivot.position.y = 7.6;
      k.add('cyl', '#c0c4ca', 0, -0.6, 0, 0.06, 1.2, 0.06);
      k.add('box', '#fffdf8', 0, -1.5, 0, 1.0, 0.6, 0.7);
      for (let i = 0; i < 6; i++) k.add('box', i % 2 ? '#e8364a' : '#fff8f0', 0, -2.05 - i * 0.55, 0, 0.9, 0.55, 0.62);
      k.add('box', '#e8364a', 0.45, -L + 0.45, 0, 1.8, 0.75, 0.64); k.add('box', '#2f9e44', 1.15, -L + 0.45, 0, 0.4, 0.77, 0.66);
      pivot.add(k.build('sock', lit));
      return { add: [gantry.build('gantry', lit), pivot], part: pivot };
    }
    case 'cookie': {
      // a giant cookie wheel on a chocolate post, a striped candy arm with a lollipop at the tip
      const hub = new Kit({ soft: true });
      hub.add('cyl', '#5b3420', 0, 0.6, 0, 1.0, 1.2, 1.0);
      k.add('cyl', '#d9a066', 0, 1.0, 0, 1.4, 0.35, 1.4);
      for (let i = 0; i < 12; i++) { const a = r() * 6.28, d = r() * 1.1; k.add('ball', '#4a2a17', Math.cos(a) * d, 1.2, Math.sin(a) * d, 0.12, 0.08, 0.12); }
      for (let i = 0; i < 5; i++) k.add('box', i % 2 ? '#ff5c8a' : '#fff8f0', 1.5 + i * 0.36, 1.0, 0, 0.36, 0.4, 0.4);
      k.add('cyl', '#ffd43b', 3.4, 1.0, 0, 0.6, 0.5, 0.6); k.add('cyl', '#ff5c8a', 3.4, 1.0, 0, 0.4, 0.54, 0.4);
      const part = k.build('cookie', lit);
      return { add: [hub.build('hub', lit), part], part };
    }
    case 'cupcake': {
      cupcake(k, 0, 0, 1.0, CANDY[Math.floor(r() * 6)], r);
      const part = k.build('cupcake', lit);
      const sh = new THREE.Mesh(new THREE.CircleGeometry(1.2, 20), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.4, depthWrite: false }));
      sh.rotation.x = -Math.PI / 2; sh.position.y = 0.06; sh.userData.shadow = true;
      return { add: [part, sh], part };
    }
  }
  return null;
}

/** Build one obstacle's model (local frame: origin at its base, facing down the course = -Z, right = +X). */
function obstacleModel(o: Obstacle): { root: THREE.Group; part: THREE.Object3D; mat: THREE.Material[] } {
  const lit = kitLit(), glow = kitGlow();
  const k = new Kit({ soft: true }), g = new Kit({ soft: true });
  const root = new THREE.Group();
  root.name = `RUSH_OB_${o.id}`;
  let part: THREE.Object3D = root;
  const add = (m: THREE.Object3D, parent: THREE.Object3D) => { parent.add(m); return m; };
  // mixed Christmas and dessert looks (owner, 15 Dec 2026: "obstacles ... should be mixed assets of candies, socks,
  // snows, reindeer"): some obstacles of a kind wear another look; what they do and where they hit does not change
  const look = OBSTACLE_LOOK[o.id];
  if (look) { const r = lookModel(o, look, lit); if (r) { root.add(...r.add); part = r.part ?? root; root.position.set(o.x, o.y, o.z); root.rotation.y = o.yaw; return { root, part, mat: [lit, glow] }; } }
  switch (o.kind) {
    case 'peppermint': case 'gear': {
      // hub post on the road, a spinning bar (peppermint: red and white candy discs at both ends)
      if (o.kind === 'peppermint') {
        candyPost(k, 0, 0, 0, 1.4, 0.55);
        add(k.build('hub', lit), root);
        const arm = new Kit({ soft: true });
        for (let i = -8; i < 8; i++) arm.add('box', i % 2 ? '#e8364a' : '#fff8f0', (i + 0.5) * 0.55, 0.95, 0, 0.55, 0.45, 0.45);
        for (const sx of [-4.4, 4.4]) { arm.add('cyl', '#fff8f0', sx, 0.95, 0, 0.75, 0.3, 0.75, 0, Math.PI / 2); arm.add('cyl', '#e8364a', sx, 0.95, 0, 0.5, 0.34, 0.5, 0, Math.PI / 2); }
        part = add(arm.build('arm', lit), root);
      } else {
        k.add('cyl6', '#4a4f57', 0, 0.6, 0, 1.0, 1.2, 1.0);
        add(k.build('hub', lit), root);
        const arm = new Kit({ soft: true });
        arm.add('cyl', '#c9a227', 0, 1.0, 0, 1.15, 0.35, 1.15);
        for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; arm.add('box', '#c9a227', Math.cos(a) * 1.25, 1.0, Math.sin(a) * 1.25, 0.35, 0.35, 0.35, -a); }
        arm.add('box', '#d6336c', 2.3, 1.0, 0, 2.6, 0.5, 0.6);
        arm.add('cyl', '#fff8f0', 3.4, 1.0, 0, 0.55, 0.55, 0.55);
        part = add(arm.build('arm', lit), root);
      }
      break;
    }
    case 'cart': {
      // a gift cart: wooden bed, wheels, stacked presents
      k.add('box', '#8b5a2b', 0, 0.55, 0, 1.9, 0.35, 2.6);
      for (const [x, z] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) k.add('cyl', '#2b2b2f', x, 0.32, z, 0.32, 0.2, 0.32, 0, 0, Math.PI / 2);
      k.add('box', '#2f9e44', -0.4, 1.15, -0.5, 0.9, 0.9, 0.9); k.add('box', '#d6336c', 0.45, 1.05, 0.55, 0.8, 0.7, 0.8); k.add('box', '#4dabf7', 0.2, 1.75, -0.3, 0.6, 0.6, 0.6);
      k.add('box', '#ffd43b', -0.4, 1.15, -0.5, 0.15, 0.92, 0.92); k.add('box', '#ffd43b', 0.45, 1.05, 0.55, 0.82, 0.72, 0.15);
      part = add(k.build('cart', lit), root);
      break;
    }
    case 'cane': {
      // a giant candy cane hanging from a gantry, swinging across the road
      const L = 6.4;
      const gantry = new Kit({ soft: true });
      for (const sx of [-8.6, 8.6]) gantry.add('box', '#5c5f66', sx, 4, 0, 0.5, 8, 0.5);
      gantry.add('box', '#5c5f66', 0, 7.9, 0, 17.7, 0.45, 0.5);
      add(gantry.build('gantry', lit), root);
      const pivot = new THREE.Group(); pivot.position.y = 7.6; root.add(pivot);
      for (let i = 0; i < 9; i++) k.add('cyl', i % 2 ? '#e8364a' : '#fff8f0', 0, -0.4 - i * (L - 0.6) / 9, 0, 0.32, (L - 0.6) / 9, 0.32);
      for (let i = 0; i < 6; i++) { const a = (i / 5) * Math.PI; k.add('cyl', i % 2 ? '#e8364a' : '#fff8f0', Math.cos(a) * 0.55 - 0.55, -0.4 + Math.sin(a) * 0.55, 0, 0.3, 0.42, 0.3, 0, 0, a); }
      k.add('box', '#e8364a', 0, -L + 0.2, 0, 1.4, 0.5, 0.5);
      part = add(k.build('cane', lit), pivot);
      part = pivot;
      break;
    }
    case 'elf': {
      // a jack-in-the-box: the box stays, the elf springs out (green tunic, pointed hat, rosy face)
      k.add('box', '#d6336c', 0, 0.45, 0, 1.4, 0.9, 1.4); k.add('box', '#ffd43b', 0, 0.45, 0, 1.45, 0.2, 1.45); k.add('box', '#ffd43b', 0, 0.92, 0.0, 1.45, 0.06, 0.22);
      add(k.build('box', lit), root);
      const elf = new Kit({ soft: true });
      for (let i = 0; i < 5; i++) elf.add('ring', '#c0c4ca', 0, 0.3 + i * 0.16, 0, 0.32, 0.32, 0.32, 0, Math.PI / 2);
      elf.add('cyl', '#2f9e44', 0, 1.3, 0, 0.36, 0.6, 0.36); elf.add('ball', '#f4c7a1', 0, 1.82, 0, 0.3, 0.3, 0.3);
      elf.add('cone', '#2f9e44', 0, 2.3, 0, 0.3, 0.7, 0.3); elf.add('ball', '#fff8f0', 0, 2.67, 0, 0.09, 0.09, 0.09);
      for (const sx of [-0.33, 0.33]) elf.add('cone', '#f4c7a1', sx, 1.86, 0, 0.08, 0.25, 0.08, 0, 0, sx > 0 ? -1.2 : 1.2);
      part = add(elf.build('elf', lit), root);
      break;
    }
    case 'snowman': {
      // pops up out of its snowbank (the bank is part of the lake dressing)
      k.add('ball', '#fbfdff', 0, 0.75, 0, 0.85, 0.8, 0.85); k.add('ball', '#fbfdff', 0, 1.75, 0, 0.6, 0.58, 0.6); k.add('ball', '#fbfdff', 0, 2.5, 0, 0.42, 0.42, 0.42);
      k.add('cone', '#f08c00', 0, 2.5, -0.5, 0.07, 0.35, 0.07, 0, -Math.PI / 2); k.add('box', '#d6336c', 0, 2.08, 0, 0.75, 0.16, 0.75);
      k.add('cyl', '#1b1b1f', 0, 3.0, 0, 0.3, 0.45, 0.3); k.add('cyl', '#1b1b1f', 0, 2.8, 0, 0.45, 0.06, 0.45);
      for (const sx of [-0.14, 0.14]) k.add('ball', '#1b1b1f', sx, 2.6, -0.38, 0.05, 0.05, 0.05);
      part = add(k.build('snowman', lit), root);
      break;
    }
    case 'soldier': {
      // a wind-up toy soldier (red coat, tall black hat) with a flashing lane light on the road before it marches in
      k.add('cyl', '#1b1b1f', -0.18, 0.45, 0, 0.14, 0.9, 0.14); k.add('cyl', '#1b1b1f', 0.18, 0.45, 0, 0.14, 0.9, 0.14);
      k.add('box', '#c92a2a', 0, 1.35, 0, 0.75, 0.9, 0.45); k.add('box', '#fff8f0', 0, 1.35, -0.24, 0.12, 0.9, 0.04); k.add('box', '#ffd43b', 0, 0.95, 0, 0.78, 0.1, 0.48);
      k.add('ball', '#f4c7a1', 0, 2.0, 0, 0.26, 0.26, 0.26); k.add('cyl', '#1b1b1f', 0, 2.5, 0, 0.27, 0.65, 0.27);
      k.add('ball', '#f4a3a3', -0.16, 1.98, -0.21, 0.05, 0.05, 0.05); k.add('ball', '#f4a3a3', 0.16, 1.98, -0.21, 0.05, 0.05, 0.05);
      k.add('cyl', '#c0c4ca', 0, 1.4, 0.4, 0.06, 0.5, 0.06, 0, Math.PI / 2);
      part = add(k.build('soldier', lit), root);
      g.add('cyl', '#ff3b3b', 0, 0.05, 0, 1.4, 0.05, 1.4);
      const lamp = add(g.build('warn', new THREE.MeshBasicMaterial({ color: '#ff3b3b', transparent: true, opacity: 0.6, depthWrite: false })), root);
      lamp.userData.warn = true;
      break;
    }
    case 'glove': {
      // decision 077: a jack-in-the-box gift by the road that punches a big red boxing glove across the lane
      const inward = -Math.sign(o.lat) || 1, dx = -inward; // lat to the left is the model's -X
      k.add('box', '#2f9e44', 0, 0.8, 0, 1.7, 1.6, 1.7); k.add('box', '#e8364a', 0, 0.8, 0, 0.32, 1.62, 1.72); k.add('box', '#e8364a', 0, 0.8, 0, 1.72, 1.62, 0.32);
      k.add('ring', '#e8364a', -0.22, 1.72, 0, 0.32, 0.32, 0.32, 0.6); k.add('ring', '#e8364a', 0.22, 1.72, 0, 0.32, 0.32, 0.32, -0.6);
      k.add('box', '#ffd43b', dx * 0.86, 0.95, 0, 0.06, 0.7, 0.7); // the hatch the glove comes out of
      add(k.build('glovebox', lit), root);
      const spring = new Kit({ soft: true });
      for (let i = 0; i < 8; i++) spring.add('box', i % 2 ? '#c0c4ca' : '#9aa0a8', dx * (i + 0.5) / 8, 0, 0, 0.1 / 1, 0.32, 0.42, 0, 0, (i % 2 ? 0.5 : -0.5));
      const sp = add(spring.build('spring', lit), root); sp.position.set(dx * 0.86, 0.95, 0); sp.userData.spring = true;
      const glove = new Kit({ soft: true });
      glove.add('ball', '#e8364a', dx * 0.35, 0, 0, 0.55, 0.5, 0.48); glove.add('ball', '#e8364a', dx * 0.2, 0.32, -0.28, 0.24, 0.22, 0.2);
      glove.add('cyl', '#fff8f0', -dx * 0.12, 0, 0, 0.36, 0.3, 0.36, 0, 0, Math.PI / 2); glove.add('ball', '#ffffff', dx * 0.5, 0.25, 0.1, 0.12, 0.08, 0.1);
      part = add(glove.build('glove', lit), root); part.position.set(dx * 0.9, 0.95, 0);
      break;
    }
    case 'reindeer': {
      // decision 077: a reindeer trotting back and forth across the road
      const r = new Kit({ soft: true }); reindeer(r, 0, 0, 1.05, 0);
      part = add(r.build('reindeer', lit), root);
      break;
    }
    case 'lollipop': {
      // decision 077: a giant swirl lollipop at the roadside that topples across the road and swings back up
      const inner = new THREE.Group(); root.add(inner);
      const h = o.size / 1.256;
      lollipop(k, 0, 0, h, 0, () => ((o.s * 7.13) % 1));
      add(k.build('lollipop', lit), inner);
      const base = new Kit({ soft: true }); base.add('dome', '#fbfdff', 0, 0, 0, 0.9, 0.6, 0.9);
      add(base.build('drift', lit), root);
      part = inner;
      break;
    }
    case 'gift': {
      k.add('box', '#2f9e44', 0, 0.75, 0, 1.6, 1.5, 1.6); k.add('box', '#ffd43b', 0, 0.75, 0, 0.3, 1.52, 1.62); k.add('box', '#ffd43b', 0, 0.75, 0, 1.62, 1.52, 0.3);
      k.add('ring', '#ffd43b', -0.2, 1.65, 0, 0.3, 0.3, 0.3, 0.6); k.add('ring', '#ffd43b', 0.2, 1.65, 0, 0.3, 0.3, 0.3, -0.6);
      part = add(k.build('gift', lit), root);
      const sh = new THREE.Mesh(new THREE.CircleGeometry(1.2, 20), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.4, depthWrite: false }));
      sh.rotation.x = -Math.PI / 2; sh.position.y = 0.06; sh.userData.shadow = true;
      root.add(sh);
      break;
    }
  }
  root.position.set(o.x, o.y, o.z);
  root.rotation.y = o.yaw;
  return { root, part, mat: [lit, glow] };
}

/** A pop-out spring per obstacle: when `out` turns on, a damped bounce (y overshoots and settles) for squash and stretch. */
const springs = new Map<string, { out: boolean; at: number }>();
function springOut(id: string, out: boolean, t: number): { y: number } {
  let s = springs.get(id);
  if (!s) { s = { out, at: -10 }; springs.set(id, s); }
  if (out && !s.out) s.at = t;
  s.out = out;
  const u = t - s.at;
  return { y: out && u >= 0 && u < 1.2 ? Math.exp(-u * 5) * Math.sin(u * 20) : 0 };
}

function Obstacles({ room }: { room: TrialRoom }) {
  const models = useMemo(() => rushObstacles.map((o) => ({ o, ...obstacleModel(o) })), []);
  useEffect(() => () => { for (const m of models) { m.root.traverse((x) => { const me = x as THREE.Mesh; if (me.isMesh) { me.geometry.dispose(); (me.material as THREE.Material).dispose(); } }); for (const mm of m.mat) mm.dispose(); } }, [models]);
  const warnSeen = useRef(new Map<string, boolean>());
  useFrame(() => {
    const t = (window as unknown as { __cnObsT?: number }).__cnObsT ?? rushRaceT(room); // review hook: pose the obstacles
    let out = 0;
    for (const { o, root, part } of models) {
      const n = obstacleAt(o, t);
      if (n.out) out++;
      switch (o.kind) {
        case 'peppermint': case 'gear': {
          // arm direction in world terms is (lx cos a + tx sin a, ...); in the model frame (+X right) that is a turn of -a from the left
          part.rotation.y = Math.PI - n.a;
          break;
        }
        case 'cart': part.position.x = -n.a; break; // lat is to the left, the model's +X is to the right
        case 'cane': part.rotation.z = Math.asin(Math.max(-1, Math.min(1, -(n.a * o.size) / 6.4))); break; // tip to the left = model -X
        case 'elf': {
          // the hat peeks out first, then the elf springs up on its coil and bounces to a stop (squash and stretch)
          const u = springOut(o.id, n.out, t);
          part.visible = n.out || n.warn;
          part.position.y = n.out ? 0.9 + u.y * 0.55 : -1.6 + Math.sin(t * 40) * 0.05;
          part.scale.set(1 / Math.sqrt(1 + u.y * 0.35), 1 + u.y * 0.35, 1 / Math.sqrt(1 + u.y * 0.35));
          part.rotation.z = n.out ? Math.sin(t * 7) * 0.12 : 0;
          break;
        }
        case 'snowman': {
          const u = springOut(o.id, n.a > 0.95, t);
          part.position.y = -3.1 + n.a * 3.1 + (n.warn ? 0.3 + Math.sin(t * 30) * 0.08 : 0);
          part.scale.set(1 - u.y * 0.15, 1 + u.y * 0.22, 1 - u.y * 0.15);
          part.rotation.z = n.a > 0.95 ? Math.sin(t * 5 + o.s) * 0.07 : 0;
          break;
        }
        case 'soldier': {
          const c = n.circles[0]; // the root sits in the lane; the soldier marches from the roadside to it
          const latNow = (c.x - o.x) * o.lx + (c.z - o.z) * o.lz;
          part.position.x = -latNow;
          part.rotation.z = n.a > 0 && n.a < 1 ? Math.sin(t * 18) * 0.12 : 0;
          root.children.forEach((ch) => { if (ch.userData.warn) ch.visible = n.warn && Math.floor(t * 6) % 2 === 0; });
          break;
        }
        case 'glove': {
          const inward = -Math.sign(o.lat) || 1, dx = -inward;
          const reach = 1.2 + n.a * o.size; // where the glove's centre is, out from the box (m)
          part.position.x = dx * (0.9 + Math.max(0, reach - 1.2));
          root.children.forEach((ch) => { if (ch.userData.spring) { ch.scale.x = Math.max(0.05, reach - 1.2); ch.visible = n.a > 0.02; } });
          part.rotation.x = n.warn ? Math.sin(t * 40) * 0.05 : 0;
          root.rotation.z = n.warn ? Math.sin(t * 34) * 0.03 : 0;
          break;
        }
        case 'reindeer': {
          const cyc = (((t + o.offset) % o.period) + o.period) % o.period;
          const goingLeft = Math.cos((cyc / o.period) * Math.PI * 2) >= 0; // lat rising: moving to the left (-X)
          part.position.x = -n.a;
          part.rotation.y = goingLeft ? -Math.PI / 2 : Math.PI / 2;
          part.position.y = Math.abs(Math.sin(t * 9 + o.s)) * 0.12; // a trot
          break;
        }
        case 'lollipop': {
          const inward = -Math.sign(o.lat) || 1;
          part.rotation.z = inward * n.a * Math.PI / 2 + (n.warn ? Math.sin(t * 22) * 0.06 : 0);
          break;
        }
        case 'gift': {
          part.visible = n.a > 0 || n.out;
          part.position.y = (1 - n.a) * 12;
          root.children.forEach((ch) => { if (ch.userData.shadow) { ch.visible = n.warn; ch.scale.setScalar(0.4 + 0.6 * Math.min(1, n.a + 0.3)); } });
          break;
        }
      }
      // a warning sound once per cycle when your kart is close (drum for soldiers, a creak for gifts)
      const seen = warnSeen.current.get(o.id) ?? false;
      if (n.warn && !seen && (o.kind === 'soldier' || o.kind === 'gift' || o.kind === 'elf' || o.kind === 'snowman' || o.kind === 'glove' || o.kind === 'lollipop') && Math.abs(localKart.s - o.s) < 45) rushSound.hazard(o.kind);
      warnSeen.current.set(o.id, n.warn);
    }
    rushLive.obstacles = models.length;
    rushLive.obstaclesOut = out;
  });
  return <>{models.map((m) => <primitive key={m.o.id} object={m.root} />)}</>;
}

/** Conveyor chevrons gliding along the factory belts (one instanced mesh). */
function Conveyors() {
  const mesh = useMemo(() => {
    const g = new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-0.9, 0), new THREE.Vector2(0, 0.7), new THREE.Vector2(0.9, 0), new THREE.Vector2(0.9, 0.35), new THREE.Vector2(0, 1.05), new THREE.Vector2(-0.9, 0.35)]));
    g.rotateX(-Math.PI / 2);
    const n = track.conveyors.reduce((a, c) => a + Math.ceil((c.s1 - c.s0) / 3) * 2, 0);
    const im = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: '#ffd43b', toneMapped: false }), n);
    im.name = 'RUSH_CONVEYOR_CHEVRONS';
    im.frustumCulled = false;
    return im;
  }, []);
  useEffect(() => () => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }, [mesh]);
  const m = useMemo(() => new THREE.Matrix4(), []), q = useMemo(() => new THREE.Quaternion(), []), up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  useFrame((st) => {
    let i = 0;
    const t = st.clock.elapsedTime;
    for (const c of track.conveyors) {
      const len = c.s1 - c.s0;
      for (let j = 0; j < Math.ceil(len / 3); j++) for (const lat of [c.lat0 + (c.lat1 - c.lat0) * 0.3, c.lat0 + (c.lat1 - c.lat0) * 0.7]) {
        const d = ((j * 3 + c.dir * t * RUSH.surface.conveyor) % len + len) % len;
        const p = sampleAt(track, c.s0 + d);
        q.setFromAxisAngle(up, p.yaw + (c.dir > 0 ? 0 : Math.PI));
        m.compose(new THREE.Vector3(p.x + p.lx * lat, p.y + 0.07, p.z + p.lz * lat), q, new THREE.Vector3(1, 1, 1));
        mesh.setMatrixAt(i++, m);
      }
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
  });
  return <primitive object={mesh} />;
}

/** Santa, his sleigh and two reindeer (original design; the reindeer have brown noses). Three kit meshes plus one
 *  glow mesh: the sleigh with Santa, his waving arm, and the reindeer team (bobs at a gallop on its own). */
function buildSanta(): THREE.Group {
  const lit = kitLit(), glow = kitGlow();
  const k = new Kit({ soft: true }), gl = new Kit({ soft: true }), arm = new Kit({ soft: true }), deer = new Kit({ soft: true });
  // sleigh (front = -Z): a deep red body with a raised back, gold trim and swirls, curled gold runners
  k.add('box', '#b3202a', 0, 0.9, 0.3, 1.9, 0.9, 2.6); k.add('box', '#951a22', 0, 1.5, 1.3, 1.95, 1.0, 0.6);
  k.add('box', '#ffd43b', 0, 1.38, 0.3, 1.98, 0.1, 2.68); k.add('box', '#ffd43b', 0, 2.02, 1.3, 2.0, 0.1, 0.66);
  for (const sx of [-0.99, 0.99]) for (const z of [-0.5, 0.3, 1.1]) k.add('ring', '#ffd43b', sx, 0.95, z, 0.28, 0.28, 0.28, Math.PI / 2);
  for (const sx of [-0.85, 0.85]) {
    k.add('box', '#ffd43b', sx, 0.22, 0.2, 0.12, 0.1, 3.3);
    k.add('ring', '#ffd43b', sx, 0.62, -1.5, 0.42, 0.42, 0.42, Math.PI / 2);
    for (const z of [-0.6, 1.0]) k.add('box', '#ffd43b', sx, 0.45, z, 0.08, 0.45, 0.08);
  }
  // the toy sack behind Santa (green, tied with gold) with presents peeking out
  k.add('ball', '#2b8a3e', 0, 1.95, 1.15, 0.75, 0.7, 0.55); k.add('cyl', '#ffd43b', 0, 2.55, 1.15, 0.22, 0.1, 0.22);
  k.add('box', '#4dabf7', -0.3, 2.65, 1.1, 0.3, 0.3, 0.3, 0.4); k.add('box', '#e8364a', 0.28, 2.7, 1.2, 0.28, 0.28, 0.28, -0.3);
  // Santa: red coat, white fur trim and beard, black belt with a gold buckle, red hat with a white bobble
  k.add('cyl', '#d6336c', 0, 1.75, 0.35, 0.58, 0.95, 0.58); k.add('cyl', '#fbfdff', 0, 1.3, 0.35, 0.6, 0.1, 0.6);
  k.add('box', '#1b1b1f', 0, 1.6, 0.35, 1.18, 0.14, 1.18); k.add('box', '#ffd43b', 0, 1.6, -0.24, 0.24, 0.18, 0.04);
  k.add('ball', '#f4c7a1', 0, 2.5, 0.35, 0.33, 0.33, 0.33); k.add('ball', '#fbfdff', 0, 2.3, 0.1, 0.38, 0.36, 0.24);
  k.add('ball', '#f08c8c', 0, 2.5, 0.02, 0.07, 0.06, 0.05); // rosy nose
  k.add('cone', '#d6336c', 0, 2.95, 0.4, 0.34, 0.55, 0.34, 0, 0.3); k.add('ball', '#fbfdff', 0, 3.2, 0.52, 0.12, 0.12, 0.12); k.add('cyl', '#fbfdff', 0, 2.72, 0.35, 0.37, 0.1, 0.37);
  k.add('cyl', '#d6336c', 0.55, 1.95, 0.05, 0.13, 0.65, 0.13, 0, 1.0); k.add('ball', '#fbfdff', 0.55, 1.75, -0.28, 0.13, 0.13, 0.13); // reins hand
  k.add('ball', '#1b1b1f', -0.11, 2.56, 0.04, 0.04, 0.04, 0.04); k.add('ball', '#1b1b1f', 0.11, 2.56, 0.04, 0.04, 0.04, 0.04);
  // the waving arm (pivot at the shoulder): Santa waves to the karts and points down his lane on a warning
  arm.add('cyl', '#d6336c', 0, 0.32, 0, 0.13, 0.65, 0.13); arm.add('ball', '#fbfdff', 0, 0.68, 0, 0.15, 0.15, 0.15);
  // a lantern on the front of the sleigh (glows)
  gl.add('box', '#ffe8a3', 0, 1.6, -1.15, 0.22, 0.3, 0.22); gl.add('gem', '#ffd43b', -0.6, 1.5, -1.0, 0.1, 0.14, 0.1); gl.add('gem', '#ffd43b', 0.6, 1.5, -1.0, 0.1, 0.14, 0.1);
  // reins and two reindeer ahead of the sleigh
  for (const sx of [-0.7, 0.7]) {
    const z = -3.2;
    deer.add('box', '#9c6b3f', sx, 1.15, z, 0.62, 0.62, 1.5); deer.add('box', '#e3c9a0', sx, 0.95, z, 0.5, 0.2, 1.3); // body, pale belly
    deer.add('ball', '#e3c9a0', sx, 1.35, z + 0.78, 0.18, 0.18, 0.12); // tail
    for (const [lx, lz] of [[-0.2, -0.55], [0.2, -0.55], [-0.2, 0.55], [0.2, 0.55]]) { deer.add('cyl', '#7a5230', sx + lx, 0.5, z + lz, 0.08, 0.8, 0.08); deer.add('cyl', '#3b2314', sx + lx, 0.08, z + lz, 0.09, 0.14, 0.09); }
    deer.add('box', '#9c6b3f', sx, 1.65, z - 0.85, 0.38, 0.38, 0.6, 0, -0.5); // head
    deer.add('ball', '#5c3a1e', sx, 1.55, z - 1.18, 0.1, 0.1, 0.1); // brown nose
    deer.add('ball', '#1b1b1f', sx - 0.15, 1.78, z - 0.95, 0.04, 0.04, 0.04); deer.add('ball', '#1b1b1f', sx + 0.15, 1.78, z - 0.95, 0.04, 0.04, 0.04);
    deer.add('box', '#c92a2a', sx, 1.35, z - 0.55, 0.64, 0.14, 0.14); deer.add('ball', '#ffd43b', sx, 1.24, z - 0.62, 0.1, 0.1, 0.1); // collar and bell
    for (const ax of [-0.15, 0.15]) { deer.add('cyl', '#e3c9a0', sx + ax, 2.05, z - 0.8, 0.04, 0.5, 0.04, 0, 0, ax > 0 ? -0.4 : 0.4); deer.add('cyl', '#e3c9a0', sx + ax * 1.8, 2.2, z - 0.85, 0.035, 0.3, 0.035, 0, 0.6, 0); }
    deer.add('box', '#5c3a1e', sx * 0.5, 1.2, -1.6, 0.04, 0.04, 2.0); // reins
    deer.add('box', '#c92a2a', sx, 1.48, z + 0.1, 0.66, 0.08, 0.5); // saddle cloth
  }
  const g = new THREE.Group();
  g.name = 'RUSH_SANTA';
  g.add(k.build('santa', lit));
  g.add(gl.build('santa_glow', glow));
  const armMesh = arm.build('santa_arm', lit);
  armMesh.position.set(-0.55, 2.15, 0.35);
  armMesh.name = 'SANTA_ARM';
  g.add(armMesh);
  const deerMesh = deer.build('santa_deer', lit);
  deerMesh.name = 'SANTA_DEER';
  g.add(deerMesh);
  return g;
}

/** Santa over the Reindeer Pursuit: hover, swoop down on a warning, charge along the lane, fly back. */
function Santa({ room }: { room: TrialRoom }) {
  const santa = useMemo(buildSanta, []);
  // lane warning ribbons, one per zone and lane (only the active one shows)
  const ribbons = useMemo(() => {
    const mat = new THREE.MeshBasicMaterial({ color: '#ff3b3b', transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false });
    const list: THREE.Mesh[] = [];
    track.santaZones.forEach((z, zi) => track.santaLanes.forEach((lane, li) => {
      const pos: number[] = [];
      const w = RUSH.santa.hitHalfWidth;
      for (let s = z.s0; s < z.s1; s += 2) {
        const p = sampleAt(track, s), q = sampleAt(track, Math.min(z.s1, s + 2));
        const P = (a: typeof p, o: number) => [a.x + a.lx * (lane + o), a.y + 0.08, a.z + a.lz * (lane + o)];
        // chevrons: every other strip, so it reads as a striped lane
        if (Math.floor((s - z.s0) / 2) % 2) continue;
        pos.push(...P(p, w), ...P(p, -w), ...P(q, -w), ...P(p, w), ...P(q, -w), ...P(q, w));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const m = new THREE.Mesh(g, mat);
      m.name = `RUSH_SANTA_LANE_${zi}_${li}`;
      m.visible = false;
      list.push(m);
    }));
    return list;
  }, []);
  useEffect(() => () => {
    santa.traverse((x) => { const me = x as THREE.Mesh; if (me.isMesh) { me.geometry.dispose(); (me.material as THREE.Material).dispose(); } });
    for (const r of ribbons) r.geometry.dispose();
    (ribbons[0]?.material as THREE.Material | undefined)?.dispose();
  }, [santa, ribbons]);
  useFrame((st) => {
    const review = (window as unknown as { __cnSanta?: NonNullable<typeof room.round.rush>['santa'] }).__cnSanta; // review hook
    const sa = review ?? room.round.rush?.santa;
    const zones = track.santaZones;
    const t = st.clock.elapsedTime;
    if (!sa || !zones.length) { santa.visible = false; for (const r of ribbons) r.visible = false; return; }
    const z = zones[sa.z] ?? zones[0];
    const lane = sa.lane;
    const p = sampleAt(track, sa.s);
    let y = p.y, yaw = p.yaw + Math.PI, tilt = 0; // facing back along the course, toward the karts
    const into = Math.max(0, rushRaceT(room) - sa.at);
    const arm = santa.getObjectByName('SANTA_ARM')!, deer = santa.getObjectByName('SANTA_DEER')!;
    let gallop = 4, wave = Math.sin(t * 5) * 0.5 - 2.2;
    // decision 077 (owner: "It should not be floating above the players ... make it back and forth rushing through
    // players"): Santa is always on the ground. Waiting, he is parked beside the road at the zone's end; he swoops
    // onto his lane to warn, charges down the zone, swings round on the road, charges back up it with the race, and
    // rests parked on the road (a blocker) before the next rush.
    const dir = sa.dir ?? 1;
    const back = dir === 1 ? Math.PI : 0; // facing the karts (dir 1) or racing with them (dir -1)
    if (sa.st === 'idle' || (room.round.phase !== 'active' && !review)) {
      const h = sampleAt(track, z.s1 + 6), side = h.half + 5;
      santa.position.set(h.x + h.lx * side, h.y, h.z + h.lz * side);
      santa.rotation.set(0, h.yaw + Math.PI * 0.5 + Math.sin(t * 0.5) * 0.15, 0, 'YXZ');
      wave = Math.sin(t * 2.5) * 0.6 - 1.8; gallop = 2.5;
    } else {
      yaw = p.yaw + back;
      if (sa.st === 'warn') {
        // the sleigh rears and shakes in place, and Santa points down the lane
        const u = Math.min(1, into / RUSH.santa.warnS);
        tilt = -0.3 * Math.sin(u * Math.PI) + Math.sin(t * 40) * 0.04 * u;
        wave = -1.6 + Math.sin(t * 14) * 0.15; gallop = 9;
      }
      if (sa.st === 'charge') { tilt = 0.12; wave = -1.4; gallop = 14; }
      if (sa.st === 'turn') {
        // swing round on the road: from facing one way to the other
        const u = Math.min(1, into / RUSH.santa.turnS);
        yaw = p.yaw + back + Math.PI * (u * u * (3 - 2 * u));
        tilt = -0.08; gallop = 7;
      }
      if (sa.st === 'rest') { yaw = p.yaw + back + Math.PI; wave = Math.sin(t * 3) * 0.5 - 2.0; gallop = 2; }
      santa.position.set(p.x + p.lx * lane, y + (sa.st === 'charge' ? Math.abs(Math.sin(t * 16)) * 0.15 : 0), p.z + p.lz * lane);
      santa.rotation.set(tilt, yaw, sa.st === 'charge' ? Math.sin(t * 8) * 0.05 : 0, 'YXZ');
    }
    arm.rotation.set(wave, 0, 0.3);
    deer.position.y = Math.abs(Math.sin(t * gallop)) * 0.18;
    deer.rotation.x = Math.sin(t * gallop) * 0.04;
    santa.visible = !!review || room.round.phase === 'active' || room.round.phase === 'lobby' || room.round.phase === 'countdown';
    const on = sa.st === 'warn' || sa.st === 'charge';
    const li = track.santaLanes.indexOf(lane);
    ribbons.forEach((r, i) => { r.visible = on && i === sa.z * track.santaLanes.length + li; });
    if (on) (ribbons[0].material as THREE.MeshBasicMaterial).opacity = sa.st === 'warn' ? (Math.floor(t * 8) % 2 ? 0.65 : 0.2) : 0.5;
    // (Santa's sounds play from the room's santaWarn event and the controller's mix: stages/rush/rushAudio.ts)
    rushLive.santa = sa.st;
    rushLive.santaVisible = santa.visible;
    rushLive.warnLane = on ? `${sa.z}:${lane}` : '';
  });
  return <>
    <primitive object={santa} />
    {ribbons.map((r) => <primitive key={r.name} object={r} />)}
  </>;
}

/** Gift boxes, decoys, Frost Trail patches, Bubble Shields, Turbo trails, Float globes and Pulse rings (instanced). */
function PowerUps({ room }: { room: TrialRoom }) {
  const sets = useMemo(() => {
    const box = new Kit({ soft: true }).add('box', '#ffffff', 0, 0, 0, 1.1, 1.1, 1.1).geometry();
    const ribbon = new Kit({ soft: true }).add('box', '#ffd43b', 0, 0, 0, 0.24, 1.14, 1.14).add('box', '#ffd43b', 0, 0, 0, 1.14, 1.14, 0.24).add('ring', '#ffd43b', -0.15, 0.62, 0, 0.22, 0.22, 0.22, 0.6).add('ring', '#ffd43b', 0.15, 0.62, 0, 0.22, 0.22, 0.22, -0.6).geometry();
    const decoy = new Kit({ soft: true });
    // a gingerbread kart with a gingerbread driver (white icing)
    decoy.add('box', '#b5713b', 0, 0.45, 0, 1.4, 0.5, 2.1); decoy.add('box', '#fff8f0', 0, 0.72, 0, 1.42, 0.06, 2.12);
    for (const [x, z] of [[-0.75, -0.7], [0.75, -0.7], [-0.75, 0.7], [0.75, 0.7]]) decoy.add('cyl', '#5c3a1e', x, 0.3, z, 0.3, 0.2, 0.3, 0, 0, Math.PI / 2);
    decoy.add('cyl', '#b5713b', 0, 1.1, 0.2, 0.35, 0.8, 0.25); decoy.add('ball', '#b5713b', 0, 1.75, 0.2, 0.3, 0.3, 0.22);
    decoy.add('ball', '#fff8f0', -0.1, 1.8, -0.02, 0.05, 0.05, 0.05); decoy.add('ball', '#fff8f0', 0.1, 1.8, -0.02, 0.05, 0.05, 0.05); decoy.add('box', '#e8364a', 0, 1.25, -0.06, 0.1, 0.1, 0.05);
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, name: string) => { const im = new THREE.InstancedMesh(geo, mat, n); im.name = name; im.count = 0; im.frustumCulled = false; return im; };
    return {
      boxes: mk(box, new THREE.MeshStandardMaterial({ roughness: 0.4, emissive: '#331100', emissiveIntensity: 0.4 }), RUSH.items.maxBoxes, 'RUSH_GIFT_BOXES'),
      ribbons: mk(ribbon, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), RUSH.items.maxBoxes, 'RUSH_GIFT_RIBBONS'),
      // Gingerbread Decoy: a brief, see-through gingerbread double of a kart (owner brief: translucent duplicate)
      decoys: mk(decoy.geometry(), Object.assign(kitLit(), { transparent: true, opacity: 0.62, depthWrite: false }), 32, 'RUSH_DECOYS'),
      // Snowglobe Float: a faint glowing globe round the kart and a soft glow on the road under it
      // decision 077: a snow-globe shell with a glass rim, a soap-film sheen and snow swirling inside
      globes: mk(new THREE.SphereGeometry(1.9, 28, 18), energyShell({ color: '#a5d8ff', rim: '#dff1ff', kind: 'globe' }), 32, 'RUSH_FLOAT_GLOBES'),
      glows: mk(new THREE.CircleGeometry(1.6, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#74c0fc', transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), 32, 'RUSH_FLOAT_GLOWS'),
      // Frost Trail (owner 16 Dec 2026: "make it look like an actual ice instead of just a circle shape with color"):
      // a frozen puddle of faceted crystals with a frosted rim and an uneven edge (T03_Frost), glossy, each patch
      // turned its own way, with a little cluster of standing ice shards in it
      frost: mk(new THREE.PlaneGeometry(RUSH.items.frost.patchR * 2.3, RUSH.items.frost.patchR * 2.3).rotateX(-Math.PI / 2), litMaterial({ map: rushTexture(frostUrl, 'frost trail', false), color: '#ffffff', roughness: 0.06, metalness: 0.1, envMap: candyEnv(), envMapIntensity: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, emissive: '#2a6f9e', emissiveIntensity: 0.25 }), 320, 'RUSH_FROST'),
      shards: mk(iceShards(RUSH.items.frost.patchR), litMaterial({ color: '#d8f3ff', roughness: 0.05, metalness: 0.1, envMap: candyEnv(), envMapIntensity: 1.1, transparent: true, opacity: 0.88, emissive: '#3a8cc4', emissiveIntensity: 0.3, flatShading: true }), 320, 'RUSH_FROST_SHARDS'),
      // decision 077: a real bubble: clear in the middle, a bright rim, rainbow film and faint rippling cells
      shields: mk(new THREE.SphereGeometry(1.7, 28, 18), energyShell({ color: '#63e6be', rim: '#c3fae8', kind: 'shield' }), 32, 'RUSH_SHIELDS'),
      // decision 077: the Pulse is a wall of golden air that rushes out and fades (two a beat apart)
      rings: mk(shockGeometry(), shockwave('#ffd43b'), 8, 'RUSH_PULSE_RINGS'),
      // decision 077: boost and Turbo flames from both exhausts (the particles in RushFx.tsx ride on top of these)
      flames: mk(flameGeometry(), flameCone(), 64, 'RUSH_BOOST_FLAMES'),
    };
  }, []);
  useEffect(() => () => { for (const im of Object.values(sets)) { im.geometry.dispose(); (im.material as THREE.Material).dispose(); } }, [sets]);
  const pulses = useRef<{ x: number; y: number; z: number; t: number }[]>([]);
  const feedSeen = useRef(0);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), v: new THREE.Vector3(), s: new THREE.Vector3(), c: new THREE.Color() }), []);
  const lines = useMemo(() => speedLines(), []);
  useEffect(() => () => { lines.geometry.dispose(); (lines.material as THREE.Material).dispose(); }, [lines]);
  const boostLook = useRef(0);
  useFrame((st, dt) => {
    const r = room.round.rush;
    const t = st.clock.elapsedTime;
    const { m, q, e, v, s, c } = tmp;
    // effects per kart (the room's, plus a review/test hook that can show any effect on any kart)
    const fxMap: Record<string, string> = { ...(r?.fx ?? {}), ...((window as unknown as { __cnFx?: Record<string, string> }).__cnFx ?? {}) };
    for (const k of ['globes', 'shields', 'flames'] as const) (sets[k].material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    // gift boxes: bob and turn
    const ids = r?.boxes ?? [];
    ids.forEach((id, i) => {
      const sp = track.boxSpawns[id];
      const y = sampleAt(track, sp.s).y + 1.0 + Math.sin(t * 2.4 + id) * 0.18;
      m.compose(v.set(sp.x, y, sp.z), q.setFromEuler(e.set(0.2, t * 1.4 + id, 0.1)), s.set(1, 1, 1));
      sets.boxes.setMatrixAt(i, m); sets.ribbons.setMatrixAt(i, m);
      sets.boxes.setColorAt(i, c.set(['#e8364a', '#2f9e44', '#4dabf7', '#ae3ec9'][id % 4]));
    });
    sets.boxes.count = sets.ribbons.count = ids.length;
    sets.boxes.instanceMatrix.needsUpdate = sets.ribbons.instanceMatrix.needsUpdate = true;
    if (sets.boxes.instanceColor) sets.boxes.instanceColor.needsUpdate = true;
    // decoys
    const dec = r?.decoys ?? [];
    dec.forEach((d, i) => { m.compose(v.set(d.x, groundY(d.x, d.z) + 0.02, d.z), q.setFromEuler(e.set(0, d.yaw + Math.sin(t * 9) * 0.05, 0)), s.set(1, 1, 1)); sets.decoys.setMatrixAt(i, m); });
    sets.decoys.count = dec.length; sets.decoys.instanceMatrix.needsUpdate = true;
    // Frost Trail patches
    const fr = (r?.frost ?? []).slice(0, 320);
    fr.forEach((f, i) => {
      // each patch turned and sized its own way (from its position, so every browser agrees)
      const h = Math.sin(f.x * 12.9898 + f.z * 78.233) * 43758.5453, u = h - Math.floor(h);
      q.setFromEuler(e.set(0, u * Math.PI * 2, 0));
      m.compose(v.set(f.x, groundY(f.x, f.z) + 0.05, f.z), q, s.set(0.9 + u * 0.25, 1, 0.9 + u * 0.25));
      sets.frost.setMatrixAt(i, m);
      sets.shards.setMatrixAt(i, m);
    });
    sets.frost.count = sets.shards.count = fr.length; sets.frost.instanceMatrix.needsUpdate = sets.shards.instanceMatrix.needsUpdate = true;
    // Bubble Shields round karts that have one up
    let n = 0;
    for (const [id, fx] of Object.entries(fxMap)) {
      if (!fx.includes('S')) continue;
      const pose = kartPoses.get(id);
      if (!pose || !pose.visible) continue;
      const k = 1 + Math.sin(t * 6) * 0.04;
      m.compose(v.set(pose.x, pose.y + 0.9, pose.z), q.identity(), s.set(k, k, k));
      sets.shields.setMatrixAt(n++, m);
    }
    sets.shields.count = n; sets.shields.instanceMatrix.needsUpdate = true;
    // Peppermint Turbo trails (and your own Space boost), Snowglobe Float glow
    let tn = 0, gn = 0, fn = 0;
    for (const [id, pose] of kartPoses) {
      if (!pose.visible || !room.players.has(id)) continue;
      const fx = fxMap[id] ?? '';
      // decision 067: boost and Turbo flames are particles now (RushFx.tsx); count the karts boosting for tests
      const turbo = fx.includes('T'), mine = id === room.id && localKart.boostFx > 0;
      if (turbo || mine) {
        tn += 2;
        // two flames out of the exhausts, licking longer at full boost; Turbo burns bigger than a Space boost
        if (fn < 63 && !(r?.flip?.includes(id))) {
          e.set(pose.pitch, pose.yaw, pose.roll, 'YXZ'); q.setFromEuler(e);
          const big = turbo ? 1.25 : 1;
          const fade = mine && !turbo ? Math.min(1, localKart.boostFx / 0.35) : 1;
          for (const side of [-0.22, 0.22]) {
            const len = (1.6 + Math.sin(t * 31 + side * 50 + fn) * 0.25 + Math.random() * 0.35) * big * fade;
            const rad = 0.17 * big * (0.6 + 0.4 * fade);
            v.set(side, 0.52, 1.36).applyQuaternion(q);
            v.x += pose.x; v.y += pose.y; v.z += pose.z;
            m.compose(v, q, s.set(rad, rad, len)); sets.flames.setMatrixAt(fn++, m);
          }
        }
      }
      if (fx.includes('F') && gn < 32) {
        const k = 1 + Math.sin(t * 4 + gn) * 0.05;
        m.compose(v.set(pose.x, pose.y + 0.8, pose.z), q.identity(), s.set(k, k, k)); sets.globes.setMatrixAt(gn, m);
        const gy = groundY(pose.x, pose.z) + 0.06;
        m.compose(v.set(pose.x, gy, pose.z), q.identity(), s.set(k, 1, k)); sets.glows.setMatrixAt(gn, m);
        gn++;
      }
    }
    sets.globes.count = sets.glows.count = gn; sets.globes.instanceMatrix.needsUpdate = sets.glows.instanceMatrix.needsUpdate = true;
    sets.flames.count = fn; sets.flames.instanceMatrix.needsUpdate = true;
    // your own boost: speed lines rush out from the middle of the screen
    const myFx = fxMap[room.id] ?? '';
    const forced = (window as unknown as { __cnBoostLook?: number }).__cnBoostLook; // review/test hook
    const want = forced ?? (localKart.active && (localKart.boostFx > 0 || myFx.includes('T')) ? 1 : 0);
    boostLook.current += (want - boostLook.current) * (1 - Math.exp(-dt * (want ? 10 : 4)));
    const lu = (lines.material as THREE.ShaderMaterial).uniforms;
    lu.uAmount.value = boostLook.current; lu.uTime.value = t; lu.uAspect.value = st.size.width / Math.max(1, st.size.height);
    lines.visible = boostLook.current > 0.01;
    rushLive.flames = fn; rushLive.speedLines = boostLook.current;
    rushLive.trails = tn / 2; rushLive.globes = gn;
    // Jingle Bell Pulse: a golden ring that grows to the pulse radius
    for (const ev of room.rushFeed) {
      if (ev.n <= feedSeen.current) continue;
      feedSeen.current = ev.n;
      if (ev.kind === 'use' && ev.item === 'pulse') { const pose = kartPoses.get(ev.id); if (pose) pulses.current.push({ x: pose.x, y: pose.y + 0.5, z: pose.z, t: 0 }); }
    }
    const hook = window as unknown as { __cnPulseAt?: (x: number, y: number, z: number) => void };
    hook.__cnPulseAt ??= (x, y, z) => { pulses.current.push({ x, y, z, t: 0 }); };
    // two rings a beat apart, like a sound wave from the bell (a frame hitch does not skip the ring)
    pulses.current = pulses.current.filter((p) => (p.t += Math.min(dt, 0.05)) < 0.75).slice(-4);
    let rn = 0;
    for (const p of pulses.current) for (const lag of [0, 0.15]) {
      const u = (p.t - lag) / 0.6;
      if (u < 0 || u > 1) continue;
      const rr = 0.5 + (RUSH.items.pulse.radius - 0.5) * u;
      m.compose(v.set(p.x, p.y - 0.4, p.z), q.identity(), s.set(rr, 0.15 + (1 - u) * 2.45, rr)); sets.rings.setMatrixAt(rn++, m);
    }
    sets.rings.count = rn; sets.rings.instanceMatrix.needsUpdate = true;
    rushLive.boxes = ids.length; rushLive.decoys = dec.length; rushLive.frost = fr.length; rushLive.shields = n;
  });
  return <>{Object.values(sets).map((im) => <primitive key={im.name} object={im} />)}<primitive object={lines} /></>;
}

const hintG = { i: -1 };
/** Road height under a point (decoys and Frost Trail lie on the road): nearest centreline sample, searched locally. */
function groundY(x: number, z: number): number {
  let best = 0, bd = Infinity;
  const a = track.samples;
  const lo = hintG.i < 0 ? 0 : Math.max(0, hintG.i - 60), hi = hintG.i < 0 ? a.length : Math.min(a.length, hintG.i + 60);
  for (let i = lo; i < hi; i++) { const d = (a[i].x - x) ** 2 + (a[i].z - z) ** 2; if (d < bd) { bd = d; best = i; } }
  if (bd > 400 && hintG.i >= 0) { hintG.i = -1; return groundY(x, z); }
  hintG.i = best;
  return a[best].y;
}

export function RushLive({ room }: { room: TrialRoom }) {
  return (
    <group name="RUSH_LIVE">
      <Obstacles room={room} />
      <Conveyors />
      <Santa room={room} />
      <PowerUps room={room} />
      <RushFx room={room} />
      <RushIce room={room} />
    </group>
  );
}
