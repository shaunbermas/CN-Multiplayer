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
import { RUSH, obstacleAt, sampleAt, type Obstacle } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { sfx } from '../../game/audio.ts';
import { Kit, candyPost, kitGlow, kitLit } from './rushKit.ts';
import { kartPoses, localKart, rushObstacles, rushRaceT, rushTrack as track } from './rushClient.ts';

/** For tests: what is on the course right now. */
export const rushLive = { boxes: 0, santa: 'idle', santaVisible: false, warnLane: '', decoys: 0, frost: 0, shields: 0, obstacles: 0, obstaclesOut: 0 };

/** Build one obstacle's model (local frame: origin at its base, facing down the course = -Z, right = +X). */
function obstacleModel(o: Obstacle): { root: THREE.Group; part: THREE.Object3D; mat: THREE.Material[] } {
  const lit = kitLit(), glow = kitGlow();
  const k = new Kit(), g = new Kit();
  const root = new THREE.Group();
  root.name = `RUSH_OB_${o.id}`;
  let part: THREE.Object3D = root;
  const add = (m: THREE.Object3D, parent: THREE.Object3D) => { parent.add(m); return m; };
  switch (o.kind) {
    case 'peppermint': case 'gear': {
      // hub post on the road, a spinning bar (peppermint: red and white candy discs at both ends)
      if (o.kind === 'peppermint') {
        candyPost(k, 0, 0, 0, 1.4, 0.55);
        add(k.build('hub', lit), root);
        const arm = new Kit();
        for (let i = -8; i < 8; i++) arm.add('box', i % 2 ? '#e8364a' : '#fff8f0', (i + 0.5) * 0.55, 0.95, 0, 0.55, 0.45, 0.45);
        for (const sx of [-4.4, 4.4]) { arm.add('cyl', '#fff8f0', sx, 0.95, 0, 0.75, 0.3, 0.75, 0, Math.PI / 2); arm.add('cyl', '#e8364a', sx, 0.95, 0, 0.5, 0.34, 0.5, 0, Math.PI / 2); }
        part = add(arm.build('arm', lit), root);
      } else {
        k.add('cyl6', '#4a4f57', 0, 0.6, 0, 1.0, 1.2, 1.0);
        add(k.build('hub', lit), root);
        const arm = new Kit();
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
      const gantry = new Kit();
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
      const elf = new Kit();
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

function Obstacles({ room }: { room: TrialRoom }) {
  const models = useMemo(() => rushObstacles.map((o) => ({ o, ...obstacleModel(o) })), []);
  useEffect(() => () => { for (const m of models) { m.root.traverse((x) => { const me = x as THREE.Mesh; if (me.isMesh) { me.geometry.dispose(); (me.material as THREE.Material).dispose(); } }); for (const mm of m.mat) mm.dispose(); } }, [models]);
  const warnSeen = useRef(new Map<string, boolean>());
  useFrame(() => {
    const t = rushRaceT(room);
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
        case 'elf': part.visible = n.out || n.warn; part.position.y = n.out ? 0.9 : -1.6 + Math.sin(t * 40) * 0.05; break; // the hat peeks out first
        case 'snowman': part.position.y = -3.1 + n.a * 3.1 + (n.warn ? 0.3 + Math.sin(t * 30) * 0.08 : 0); break;
        case 'soldier': {
          const c = n.circles[0]; // the root sits in the lane; the soldier marches from the roadside to it
          const latNow = (c.x - o.x) * o.lx + (c.z - o.z) * o.lz;
          part.position.x = -latNow;
          part.rotation.z = n.a > 0 && n.a < 1 ? Math.sin(t * 18) * 0.12 : 0;
          root.children.forEach((ch) => { if (ch.userData.warn) ch.visible = n.warn && Math.floor(t * 6) % 2 === 0; });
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
      if (n.warn && !seen && (o.kind === 'soldier' || o.kind === 'gift') && Math.abs(localKart.s - o.s) < 45) sfx.bell(o.kind === 'soldier' ? 196 : 330, 0, 0.05);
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

/** Santa, his sleigh and two reindeer: one kit mesh (original design; the reindeer have brown noses). */
function buildSanta(): THREE.Group {
  const lit = kitLit();
  const k = new Kit();
  // sleigh (front = -Z): red body with a curled gold front, gold runners
  k.add('box', '#c92a2a', 0, 0.9, 0.3, 1.9, 0.9, 2.6); k.add('box', '#a61e1e', 0, 1.45, 1.35, 1.9, 0.9, 0.5);
  k.add('box', '#ffd43b', 0, 1.38, 0.3, 1.95, 0.1, 2.65);
  for (const sx of [-0.85, 0.85]) { k.add('box', '#ffd43b', sx, 0.25, 0.2, 0.12, 0.12, 3.2); k.add('ring', '#ffd43b', sx, 0.62, -1.45, 0.42, 0.42, 0.42, Math.PI / 2); }
  // Santa: red coat, white trim and beard, black belt, red hat with a white bobble
  k.add('cyl', '#d6336c', 0, 1.75, 0.45, 0.55, 0.95, 0.55); k.add('box', '#1b1b1f', 0, 1.6, 0.45, 1.14, 0.14, 1.14); k.add('box', '#ffd43b', 0, 1.6, -0.12, 0.22, 0.16, 0.04);
  k.add('ball', '#f4c7a1', 0, 2.5, 0.45, 0.33, 0.33, 0.33); k.add('ball', '#fbfdff', 0, 2.32, 0.18, 0.36, 0.34, 0.22);
  k.add('cone', '#d6336c', 0, 2.95, 0.5, 0.33, 0.55, 0.33, 0, 0.3); k.add('ball', '#fbfdff', 0, 3.2, 0.62, 0.11, 0.11, 0.11); k.add('cyl', '#fbfdff', 0, 2.72, 0.45, 0.36, 0.1, 0.36);
  for (const sx of [-0.55, 0.55]) { k.add('cyl', '#d6336c', sx, 1.95, 0.15, 0.13, 0.65, 0.13, 0, 1.0); k.add('ball', '#fbfdff', sx, 1.75, -0.18, 0.13, 0.13, 0.13); }
  k.add('ball', '#1b1b1f', -0.11, 2.56, 0.14, 0.04, 0.04, 0.04); k.add('ball', '#1b1b1f', 0.11, 2.56, 0.14, 0.04, 0.04, 0.04);
  // reins and two reindeer ahead of the sleigh
  for (const sx of [-0.7, 0.7]) {
    const z = -3.2;
    k.add('box', '#9c6b3f', sx, 1.15, z, 0.6, 0.6, 1.5); // body
    for (const [lx, lz] of [[-0.2, -0.55], [0.2, -0.55], [-0.2, 0.55], [0.2, 0.55]]) k.add('cyl', '#7a5230', sx + lx, 0.45, z + lz, 0.08, 0.9, 0.08);
    k.add('box', '#9c6b3f', sx, 1.65, z - 0.85, 0.38, 0.38, 0.6, 0, -0.5); // head
    k.add('ball', '#5c3a1e', sx, 1.55, z - 1.18, 0.1, 0.1, 0.1); // brown nose
    k.add('box', '#c92a2a', sx, 1.35, z - 0.55, 0.62, 0.12, 0.12); k.add('ball', '#ffd43b', sx, 1.25, z - 0.6, 0.09, 0.09, 0.09); // collar and bell
    for (const ax of [-0.15, 0.15]) { k.add('cyl', '#e3c9a0', sx + ax, 2.05, z - 0.8, 0.04, 0.5, 0.04, 0, 0, ax > 0 ? -0.4 : 0.4); k.add('cyl', '#e3c9a0', sx + ax * 1.8, 2.2, z - 0.85, 0.035, 0.3, 0.035, 0, 0.6, 0); }
    k.add('box', '#5c3a1e', sx * 0.5, 1.2, -1.6, 0.04, 0.04, 2.0);
  }
  const g = new THREE.Group();
  g.name = 'RUSH_SANTA';
  const mesh = k.build('santa', lit);
  g.add(mesh);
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
  const last = useRef('');
  useFrame((st) => {
    const sa = room.round.rush?.santa;
    const zones = track.santaZones;
    const t = st.clock.elapsedTime;
    if (!sa || !zones.length) { santa.visible = false; for (const r of ribbons) r.visible = false; return; }
    const z = zones[sa.z] ?? zones[0];
    const lane = sa.lane;
    const p = sampleAt(track, sa.s);
    let y = p.y, yaw = p.yaw + Math.PI, tilt = 0; // facing back along the course, toward the karts
    const into = Math.max(0, rushRaceT(room) - sa.at);
    if (sa.st === 'idle' || sa.st === 'rest' || room.round.phase !== 'active') {
      const h = sampleAt(track, z.s1 + 8);
      santa.position.set(h.x + Math.sin(t * 0.6) * 3, h.y + 9 + Math.sin(t * 1.3) * 0.6, h.z + Math.cos(t * 0.6) * 3);
      santa.rotation.set(0, h.yaw + Math.PI + Math.sin(t * 0.6) * 0.4, 0);
    } else {
      if (sa.st === 'warn') { y += Math.max(0, 6 * (1 - into / RUSH.santa.warnS)); tilt = 0.25; }
      if (sa.st === 'return') { y += 2 + 5 * Math.min(1, into / RUSH.santa.returnS); yaw = p.yaw; }
      santa.position.set(p.x + p.lx * lane, y + (sa.st === 'charge' ? Math.abs(Math.sin(t * 16)) * 0.15 : 0), p.z + p.lz * lane);
      santa.rotation.set(tilt, yaw, 0, 'YXZ');
    }
    santa.visible = room.round.phase === 'active' || room.round.phase === 'lobby' || room.round.phase === 'countdown';
    const on = sa.st === 'warn' || sa.st === 'charge';
    const li = track.santaLanes.indexOf(lane);
    ribbons.forEach((r, i) => { r.visible = on && i === sa.z * track.santaLanes.length + li; });
    if (on) (ribbons[0].material as THREE.MeshBasicMaterial).opacity = sa.st === 'warn' ? (Math.floor(t * 8) % 2 ? 0.65 : 0.2) : 0.5;
    // sleigh bells for karts near the zone
    const key = `${sa.st}${sa.z}`;
    if (key !== last.current) {
      last.current = key;
      if (sa.st === 'warn' && localKart.s > z.s0 - 80 && localKart.s < z.s1 + 10) { sfx.bell(1318.5, 0, 0.06); sfx.bell(1568, 0.12, 0.06); sfx.bell(1318.5, 0.24, 0.06); }
    }
    rushLive.santa = sa.st;
    rushLive.santaVisible = santa.visible;
    rushLive.warnLane = on ? `${sa.z}:${lane}` : '';
  });
  return <>
    <primitive object={santa} />
    {ribbons.map((r) => <primitive key={r.name} object={r} />)}
  </>;
}

/** Gift boxes, decoys, Frost Trail patches, Bubble Shields and Pulse rings (instanced). */
function PowerUps({ room }: { room: TrialRoom }) {
  const sets = useMemo(() => {
    const box = new Kit().add('box', '#ffffff', 0, 0, 0, 1.1, 1.1, 1.1).geometry();
    const ribbon = new Kit().add('box', '#ffd43b', 0, 0, 0, 0.24, 1.14, 1.14).add('box', '#ffd43b', 0, 0, 0, 1.14, 1.14, 0.24).add('ring', '#ffd43b', -0.15, 0.62, 0, 0.22, 0.22, 0.22, 0.6).add('ring', '#ffd43b', 0.15, 0.62, 0, 0.22, 0.22, 0.22, -0.6).geometry();
    const decoy = new Kit();
    // a gingerbread kart with a gingerbread driver (white icing)
    decoy.add('box', '#b5713b', 0, 0.45, 0, 1.4, 0.5, 2.1); decoy.add('box', '#fff8f0', 0, 0.72, 0, 1.42, 0.06, 2.12);
    for (const [x, z] of [[-0.75, -0.7], [0.75, -0.7], [-0.75, 0.7], [0.75, 0.7]]) decoy.add('cyl', '#5c3a1e', x, 0.3, z, 0.3, 0.2, 0.3, 0, 0, Math.PI / 2);
    decoy.add('cyl', '#b5713b', 0, 1.1, 0.2, 0.35, 0.8, 0.25); decoy.add('ball', '#b5713b', 0, 1.75, 0.2, 0.3, 0.3, 0.22);
    decoy.add('ball', '#fff8f0', -0.1, 1.8, -0.02, 0.05, 0.05, 0.05); decoy.add('ball', '#fff8f0', 0.1, 1.8, -0.02, 0.05, 0.05, 0.05); decoy.add('box', '#e8364a', 0, 1.25, -0.06, 0.1, 0.1, 0.05);
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, name: string) => { const im = new THREE.InstancedMesh(geo, mat, n); im.name = name; im.count = 0; im.frustumCulled = false; return im; };
    return {
      boxes: mk(box, new THREE.MeshStandardMaterial({ roughness: 0.4, emissive: '#331100', emissiveIntensity: 0.4 }), RUSH.items.maxBoxes, 'RUSH_GIFT_BOXES'),
      ribbons: mk(ribbon, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), RUSH.items.maxBoxes, 'RUSH_GIFT_RIBBONS'),
      decoys: mk(decoy.geometry(), kitLit(), 32, 'RUSH_DECOYS'),
      frost: mk(new THREE.CircleGeometry(RUSH.items.frost.patchR, 14).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#d0ebff', roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.8, depthWrite: false }), 320, 'RUSH_FROST'),
      shields: mk(new THREE.SphereGeometry(1.7, 16, 12), new THREE.MeshBasicMaterial({ color: '#63e6be', transparent: true, opacity: 0.25, depthWrite: false }), 32, 'RUSH_SHIELDS'),
      rings: mk(new THREE.TorusGeometry(1, 0.12, 6, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd43b', transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }), 8, 'RUSH_PULSE_RINGS'),
    };
  }, []);
  useEffect(() => () => { for (const im of Object.values(sets)) { im.geometry.dispose(); (im.material as THREE.Material).dispose(); } }, [sets]);
  const pulses = useRef<{ x: number; y: number; z: number; t: number }[]>([]);
  const feedSeen = useRef(0);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), v: new THREE.Vector3(), s: new THREE.Vector3(), c: new THREE.Color() }), []);
  useFrame((st, dt) => {
    const r = room.round.rush;
    const t = st.clock.elapsedTime;
    const { m, q, e, v, s, c } = tmp;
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
    fr.forEach((f, i) => { m.compose(v.set(f.x, groundY(f.x, f.z) + 0.05, f.z), q.identity(), s.set(1, 1, 1)); sets.frost.setMatrixAt(i, m); });
    sets.frost.count = fr.length; sets.frost.instanceMatrix.needsUpdate = true;
    // Bubble Shields round karts that have one up
    let n = 0;
    for (const [id, fx] of Object.entries(r?.fx ?? {})) {
      if (!fx.includes('S')) continue;
      const pose = kartPoses.get(id);
      if (!pose || !pose.visible) continue;
      const k = 1 + Math.sin(t * 6) * 0.04;
      m.compose(v.set(pose.x, pose.y + 0.9, pose.z), q.identity(), s.set(k, k, k));
      sets.shields.setMatrixAt(n++, m);
    }
    sets.shields.count = n; sets.shields.instanceMatrix.needsUpdate = true;
    // Jingle Bell Pulse: a golden ring that grows to the pulse radius
    for (const ev of room.rushFeed) {
      if (ev.n <= feedSeen.current) continue;
      feedSeen.current = ev.n;
      if (ev.kind === 'use' && ev.item === 'pulse') { const pose = kartPoses.get(ev.id); if (pose) pulses.current.push({ x: pose.x, y: pose.y + 0.5, z: pose.z, t: 0 }); }
    }
    pulses.current = pulses.current.filter((p) => (p.t += dt) < 0.6).slice(-8);
    pulses.current.forEach((p, i) => { const rr = 0.5 + (RUSH.items.pulse.radius - 0.5) * (p.t / 0.6); m.compose(v.set(p.x, p.y, p.z), q.identity(), s.set(rr, 1, rr)); sets.rings.setMatrixAt(i, m); });
    sets.rings.count = pulses.current.length; sets.rings.instanceMatrix.needsUpdate = true;
    rushLive.boxes = ids.length; rushLive.decoys = dec.length; rushLive.frost = fr.length; rushLive.shields = n;
  });
  return <>{Object.values(sets).map((im) => <primitive key={im.name} object={im} />)}</>;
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
    </group>
  );
}
