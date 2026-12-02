// Stage 1.5 (Prompt 05): visible models for the obstacle twist. Collision lives in packages/shared/src/
// obstacles.ts and runs on the server (authority) and in prediction; this only draws the same shapes.
//   - barricade rows: each segment dressed as a modular kit (jersey barriers, crates, tyres, drums, pipes, timber
//     barricades, fallen equipment, containers by the fences), merged into one mesh per material (obstacleKits.ts)
//   - sliding gate: steel panel with hazard stripes on ground rails; its beacon blinks amber while it moves
//     (green / warning) and turns solid red when it is frozen (red light), so its state is readable
//   - decision 056 hazards: padded sweeper arms spinning round striped posts, and padded wrecking bags swinging from
//     an overhead gantry. Both follow green time (shared sweeperAngle / hammerX), so they freeze on red like the gate
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { gateX, greenTime, hammerX, sweeperAngle } from '@cn-trials/shared';
import type { TrialRoom } from '../../net.ts';
import { scheduleFor, signalView } from '../../game/roundClock.ts';
import { stageObstacles } from '../../game/stage.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildKitMeshes, kitMaterials } from './obstacleKits.ts';

export const obstacleStatus = { shown: false, barricades: 0, gateX: 0, gateMoving: false, sweepers: 0, hammers: 0 };

/** Rope length of the wrecking bags (m); the gantry beam is this high plus the bag's resting height. */
const ROPE = 8.2, BEAM_Y = 9;
const tmpM = new THREE.Matrix4(), tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), ONE = new THREE.Vector3(1, 1, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0), Z_AXIS = new THREE.Vector3(0, 0, 1);

function hazardTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8d8a84'; g.fillRect(0, 0, 256, 64);                 // weathered concrete
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(40,38,34,${Math.random() * 0.12})`; g.fillRect(Math.random() * 256, Math.random() * 64, 3, 2); }
  g.save(); g.beginPath(); g.rect(0, 6, 256, 18); g.clip();             // hazard band near the top
  for (let x = -64; x < 320; x += 32) { g.fillStyle = '#e0a21c'; g.beginPath(); g.moveTo(x, 24); g.lineTo(x + 16, 24); g.lineTo(x + 34, 6); g.lineTo(x + 18, 6); g.fill(); }
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function Obstacles({ room, shadows }: { room: TrialRoom; shadows: boolean }) {
  const o = stageObstacles;
  const gate = useRef<THREE.Group>(null);
  const beacon = useRef<THREE.MeshStandardMaterial>(null);
  const root = useRef<THREE.Group>(null);
  const built = useMemo(() => {
    if (!o) return null;
    const tex = hazardTexture();
    const kitMats = kitMaterials();
    const barricades = new THREE.Group();
    barricades.name = 'OBS_STG01_Barricades';
    for (const m of buildKitMeshes(o.barricades, kitMats)) barricades.add(m);
    const steelTex = tex.clone(); steelTex.repeat.set(2, 1); steelTex.needsUpdate = true;
    const steel = new THREE.MeshStandardMaterial({ map: steelTex, color: '#b9b4aa', roughness: 0.45, metalness: 0.6 });
    const rail = new THREE.MeshStandardMaterial({ color: '#3a3d40', roughness: 0.4, metalness: 0.8 });
    const travel = o.gate.amplitude + o.gate.halfWidth;
    const rails = new THREE.Mesh(new THREE.BoxGeometry(travel * 2 + 2, 0.06, 0.14), rail);
    rails.position.set(o.gate.centreX, 0.03, o.gate.z);
    rails.name = 'OBS_STG01_GateRail';
    // Decision 056 hazards, drawn in three draw calls: the static posts and gantry (one merged mesh), the sweeper arms
    // (one instanced mesh) and the hammer bags with their ropes (one instanced mesh). Vertex colours, no texture.
    const hazardMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    const tint = (g: THREE.BufferGeometry, hex: string) => {
      const c = new THREE.Color(hex), n = g.getAttribute('position').count, arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      g.deleteAttribute('uv');
      return g.index ? g.toNonIndexed() : g;
    };
    const R = o.sweepers[0]?.radius ?? 7, seg = 8;
    const armGeo = mergeGeometries(Array.from({ length: seg }, (_, i) =>
      tint(new THREE.BoxGeometry(R / seg, 0.36, 0.36).translate((R / seg) * (i + 0.5), 0.6, 0), i % 2 ? '#f2c230' : '#d8352a')), false)!;
    const bagGeo = mergeGeometries([
      tint(new THREE.BoxGeometry(0.05, ROPE, 0.05).translate(0, -ROPE / 2, 0), '#3a3d40'),
      tint(new THREE.CylinderGeometry(0.6, 0.6, 1.2, 14).translate(0, -ROPE - 0.1, 0), '#d8352a'),
      tint(new THREE.CylinderGeometry(0.62, 0.62, 0.14, 14).translate(0, -ROPE + 0.55, 0), '#f2c230'),
    ], false)!;
    const statics: THREE.BufferGeometry[] = [];
    for (const sw of o.sweepers) {
      statics.push(tint(new THREE.CylinderGeometry(0.4, 0.45, 1.4, 12).translate(sw.x, 0.7, sw.z), '#d8352a'));
      statics.push(tint(new THREE.CylinderGeometry(0.42, 0.42, 0.2, 12).translate(sw.x, 1.2, sw.z), '#f2c230'));
    }
    if (o.hammers.length) {
      const z = o.hammers[0].z;
      statics.push(tint(new THREE.BoxGeometry(62, 0.4, 0.4).translate(0, BEAM_Y, z), '#3a3d40'));
      for (const x of [-30.8, 30.8]) statics.push(tint(new THREE.BoxGeometry(0.4, BEAM_Y, 0.4).translate(x, BEAM_Y / 2, z), '#3a3d40'));
    }
    const hazardStatic = new THREE.Mesh(statics.length ? mergeGeometries(statics, false)! : new THREE.BufferGeometry(), hazardMat);
    hazardStatic.name = 'OBS_STG01_HazardFrames';
    const armMesh = new THREE.InstancedMesh(armGeo, hazardMat, Math.max(1, o.sweepers.length));
    armMesh.name = 'OBS_STG01_Sweepers'; armMesh.count = o.sweepers.length; armMesh.frustumCulled = false;
    const bagMesh = new THREE.InstancedMesh(bagGeo, hazardMat, Math.max(1, o.hammers.length));
    bagMesh.name = 'OBS_STG01_Hammers'; bagMesh.count = o.hammers.length; bagMesh.frustumCulled = false;
    for (const g of [...statics, armGeo, bagGeo]) g.computeBoundingSphere();
    return { tex, steelTex, kitMats, steel, rail, barricades, rails, hazardMat, hazardStatic, armMesh, bagMesh };
  }, [o]);
  useEffect(() => () => {
    if (!built) return;
    built.barricades.traverse((x) => { if ((x as THREE.Mesh).isMesh) (x as THREE.Mesh).geometry.dispose(); });
    built.rails.geometry.dispose();
    for (const m of Object.values(built.kitMats)) { m.map?.dispose(); m.dispose(); }
    built.tex.dispose(); built.steelTex.dispose(); built.steel.dispose(); built.rail.dispose();
    built.hazardMat.dispose(); built.hazardStatic.geometry.dispose(); built.armMesh.geometry.dispose(); built.bagMesh.geometry.dispose();
    built.armMesh.dispose(); built.bagMesh.dispose();
  }, [built]);
  useEffect(() => { if (root.current) root.current.traverse((x) => { if ((x as THREE.Mesh).isMesh) { const hz = x.name.startsWith('OBS_STG01_Haz') || x.name === 'OBS_STG01_Sweepers' || x.name === 'OBS_STG01_Hammers'; x.castShadow = shadows && !hz; x.receiveShadow = shadows; } }); }, [shadows, built]);
  useFrame((state) => {
    const r = root.current;
    if (!r || !o) return;
    const on = room.round.obstacles; // always on (decision 031), lobby included
    r.visible = on;
    obstacleStatus.shown = on;
    obstacleStatus.barricades = on ? o.barricades.length : 0;
    if (!on) return;
    const v = signalView(room);
    const gt = room.round.phase === 'active' ? greenTime(scheduleFor(room.round.seed), v.elapsed) : 0;
    const x = gateX(o, gt);
    if (gate.current) gate.current.position.x = x;
    const moving = room.round.phase === 'active' && v.signal !== 'red';
    const { armMesh, bagMesh } = built!;
    o.sweepers.forEach((sw, i) => {
      tmpM.compose(tmpV.set(sw.x, 0, sw.z), tmpQ.setFromAxisAngle(Y_AXIS, -sweeperAngle(sw, gt)), ONE);
      armMesh.setMatrixAt(i, tmpM);
    });
    o.hammers.forEach((hm, i) => {
      const phi = Math.asin(Math.max(-1, Math.min(1, (hammerX(hm, gt) - hm.x) / ROPE)));
      tmpM.compose(tmpV.set(hm.x, BEAM_Y, hm.z), tmpQ.setFromAxisAngle(Z_AXIS, phi), ONE);
      bagMesh.setMatrixAt(i, tmpM);
    });
    armMesh.instanceMatrix.needsUpdate = true; bagMesh.instanceMatrix.needsUpdate = true;
    obstacleStatus.sweepers = o.sweepers.length;
    obstacleStatus.hammers = o.hammers.length;
    obstacleStatus.gateX = +x.toFixed(2);
    obstacleStatus.gateMoving = moving;
    if (beacon.current) {
      const blink = moving ? (Math.sin(state.clock.elapsedTime * 9) > 0 ? 6 : 0.3) : 3;
      beacon.current.emissive.set(moving ? '#ffae22' : '#ff2a1a');
      beacon.current.emissiveIntensity = blink;
    }
  });
  if (!o || !built) return null;
  const w = o.gate.halfWidth * 2, h = o.gate.height, d = o.gate.halfDepth * 2;
  return (
    <group ref={root} name="OBS_STG01" visible={false}>
      <primitive object={built.barricades} />
      <primitive object={built.rails} />
      <group ref={gate} position={[o.gate.centreX, 0, o.gate.z]} name="OBS_STG01_Gate">
        <mesh material={built.steel} position={[0, h * 0.55, 0]}><boxGeometry args={[w, h * 0.7, d * 0.5]} /></mesh>
        <mesh material={built.rail} position={[-w / 2, h / 2, 0]}><boxGeometry args={[0.18, h, d]} /></mesh>
        <mesh material={built.rail} position={[w / 2, h / 2, 0]}><boxGeometry args={[0.18, h, d]} /></mesh>
        <mesh material={built.rail} position={[0, 0.12, 0]}><boxGeometry args={[w, 0.24, d]} /></mesh>
        <mesh position={[0, h + 0.15, 0]}>
          <sphereGeometry args={[0.16, 12, 8]} />
          <meshStandardMaterial ref={beacon} color="#331100" emissive="#ffae22" emissiveIntensity={2} />
        </mesh>
      </group>
      <primitive object={built.hazardStatic} />
      <primitive object={built.armMesh} />
      <primitive object={built.bagMesh} />
    </group>
  );
}
