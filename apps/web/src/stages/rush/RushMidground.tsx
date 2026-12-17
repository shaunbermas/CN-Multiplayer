// Stage 03 · Jingle Rush midground (decision 077; owner, 16 Dec 2026: "incorporate the same treatment you did in stage
// 1 wherein we have a matte painting as a background (Mountains), then there's middle ground assets where it's real 3d
// and quite realistic. There's also some PNG trees you incorporated that are not quite visible in stage 1 which are
// good. You can use that as well in stage 3"). Between the course and the painted snowy mountains:
//   - snowy 3D pine woods in clumps (layered tiers with snow on each, a gold star on some), lit and fogged
//   - Stage 01's tree cutouts (stage15/TREE_Cutout_Atlas, conifers only) on crossed quads farther out, half lost in
//     the fog like they are in Stage 01
//   - soft snow drifts and hills, a few snow-capped boulders
//   - a scattering of giant candy (canes, lollipops, gumdrops) so it stays a candyland Christmas, not a wilderness
// One instanced draw call per kind; placed once with a fixed seed, clear of every part of the road, the frozen lake
// and the canyon. Decorative only: no collision.
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { rng, sampleAt } from '@cn-trials/shared';
import treesUrl from '../../../../../blender/exports/stage15/TREE_Cutout_Atlas.webp?url';
import { useQuality, type Quality } from '../../game/quality.ts';
import { Kit, kitLit, litMaterial } from './rushKit.ts';
import { giantCane, gumdrop, lollipop, rushArtStatus, rushTexture } from './RushArt.tsx';
import { rushTrack as track } from './rushClient.ts';

/** For tests and the perf report. */
export const rushMidground = { pines: 0, cutouts: 0, drifts: 0, candy: 0 };

/** Per tier: 3D pines, tree cutouts, snow drifts, giant candy. */
export const MIDGROUND: Record<Quality, { pines: number; cutouts: number; drifts: number; candy: number }> = {
  low: { pines: 0, cutouts: 220, drifts: 26, candy: 10 },
  medium: { pines: 0, cutouts: 420, drifts: 44, candy: 18 },
  high: { pines: 0, cutouts: 600, drifts: 60, candy: 26 },
};

/** The four conifer cells of the Stage 01 tree atlas (top row of a 4 x 2 grid; u0, v0, du, dv with v up). */
const CONIFERS = [0, 1, 2, 3].map((i) => [i * 0.25, 0.5, 0.25, 0.5]);

/** Distance from a point to the nearest road edge (sampled every 4 m), the lake and the canyon count as road. */
function makeClearance() {
  const pts = track.samples.filter((_, i) => i % 2 === 0);
  const lk = track.sections[4], br = track.sections[2];
  const lake = sampleAt(track, (lk.from + lk.to) / 2), canyon = sampleAt(track, (br.from + br.to) / 2);
  return (x: number, z: number) => {
    let best = Infinity;
    for (const q of pts) { const d = Math.hypot(q.x - x, q.z - z) - q.half; if (d < best) best = d; }
    best = Math.min(best, Math.hypot(lake.x - x, lake.z - z) - 100, Math.hypot(canyon.x - x, canyon.z - z) - 120);
    return best;
  };
}

/** Crossed quads (two planes) of unit height standing on y = 0, mapped to one atlas cell (uv attribute per cell). */
function crossedQuad(): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let p = 0; p < 2; p++) {
    const a = (p * Math.PI) / 2, cx = Math.cos(a) * 0.25, cz = Math.sin(a) * 0.25, b = pos.length / 3;
    pos.push(-cx, 0, -cz, cx, 0, cz, cx, 1, cz, -cx, 1, -cz);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** One pine cutout: base point, height (m), turn and which of the four conifer cells. */
export interface PinePlacement { x: number; y: number; z: number; h: number; yaw: number; cell: number }

/**
 * Stage 01's realistic conifer cutouts as crossed quads, one instanced mesh, with a dusting of snow on the upper
 * branches. Used for the midground woods and the pines beside the road.
 */
export function pineCutouts(name: string, place: PinePlacement[], tint: string): THREE.InstancedMesh {
  const tex = rushTexture(treesUrl, 'Stage 01 tree cutouts', false);
  const geo = crossedQuad();
  const n = Math.max(1, place.length);
  const cellAttr = new Float32Array(n * 4);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, color: tint }), n);
  mesh.name = name;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  place.forEach((p, i) => {
    m.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.yaw), s.set(p.h, p.h, p.h));
    mesh.setMatrixAt(i, m);
    cellAttr.set(CONIFERS[p.cell % 4], i * 4);
  });
  mesh.count = place.length;
  geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cellAttr, 4));
  (mesh.material as THREE.MeshLambertMaterial).onBeforeCompile = (sh) => {
    sh.vertexShader = 'attribute vec4 aCell;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n  vMapUv = aCell.xy + uv * aCell.zw;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.96, 1.0), smoothstep(0.62, 0.95, fract(vMapUv.y * 2.0)) * 0.55);');
  };
  mesh.computeBoundingSphere();
  return mesh;
}

export function RushMidground() {
  const quality = useQuality();
  const o = useMemo(() => {
    const cfg = MIDGROUND[quality];
    const r = rng(7606);
    const clear = makeClearance();
    const b = track.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const half = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
    const maxR = half + 160; // the painted snowy woods stand at half + 190
    /** A random spot `lo`..`hi` m from any road, inside the painted woods. */
    const spot = (lo: number, hi: number, tries = 40): [number, number] | null => {
      for (let t = 0; t < tries; t++) {
        const a = r() * Math.PI * 2, d = Math.sqrt(r()) * maxR;
        const x = cx + Math.sin(a) * d, z = cz + Math.cos(a) * d;
        const c = clear(x, z);
        if (c >= lo && c <= hi) return [x, z];
      }
      return null;
    };
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

    // ---- pines: Stage 01's realistic conifer cutouts in loose clumps (owner, 16 Dec 2026 8:36 PM: "I prefer you use
    // actual pine tree, the ones at the back ... as it looks too fake. maybe lessen it": the layered cone pines are gone)
    const place: PinePlacement[] = [];
    for (let tries = 0; place.length < cfg.cutouts && tries < cfg.cutouts * 4; tries++) {
      // decision 089 (owner, 18 Dec 2026: "remove the tree in the middle. There should not be any normal tree in the
      // field"): no plain pines in the field between the roads; they stand back in the woods, 45 m or more from any road
      const c = spot(50, 200);
      if (!c) break;
      const k = 2 + Math.floor(r() * 5);
      for (let i = 0; i < k && place.length < cfg.cutouts; i++) {
        const x = c[0] + (r() - 0.5) * 26, z = c[1] + (r() - 0.5) * 26;
        if (clear(x, z) < 45) continue;
        place.push({ x, y: -0.3, z, h: 9 + r() * 14, yaw: r() * 6.28, cell: Math.floor(r() * 4) });
      }
    }
    const cutouts = pineCutouts('RUSH_MID_TREE_CUTOUTS', place, '#c9d6e6');
    const tex = (cutouts.material as THREE.MeshLambertMaterial).map!;
    rushMidground.pines = 0;
    rushMidground.cutouts = place.length;

    // ---- snow drifts and hills (squashed spheres), a few with a boulder poking out
    const drifts = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), litMaterial({ color: '#f3f7ff', roughness: 0.85 }), cfg.drifts);
    drifts.name = 'RUSH_MID_DRIFTS';
    let n = 0;
    while (n < cfg.drifts) {
      const c = spot(24, 160);
      if (!c) break;
      const w = 8 + r() * 22;
      m.compose(v.set(c[0], -0.6, c[1]), q.setFromAxisAngle(up, r() * 6.28), s.set(w, w * (0.12 + r() * 0.16), w * (0.6 + r() * 0.5)));
      drifts.setMatrixAt(n++, m);
    }
    drifts.count = n;
    drifts.computeBoundingSphere();
    rushMidground.drifts = n;

    // ---- giant candy standing in the snow (canes, lollipops, gumdrops): one merged kit, scaled up
    const kit = new Kit({ soft: true });
    let nc = 0;
    for (let i = 0; i < cfg.candy; i++) {
      const c = spot(26, 120);
      if (!c) break;
      const t = r();
      if (t < 0.4) giantCane(kit, c[0], c[1], 10 + r() * 8, r() * 6.28, 0.55);
      else if (t < 0.7) lollipop(kit, c[0], c[1], 8 + r() * 6, r() * 6.28, r);
      else gumdrop(kit, c[0], c[1], 3 + r() * 3, ['#ff6b9a', '#69db7c', '#ffd43b', '#74c0fc', '#b197fc'][Math.floor(r() * 5)]);
      nc++;
    }
    const candy = kit.build('RUSH_MID_CANDY', kitLit());
    rushMidground.candy = nc;
    void rushArtStatus;
    return { cutouts, drifts, candy, tex };
  }, [quality]);
  useEffect(() => () => {
    for (const mesh of [o.cutouts, o.drifts, o.candy]) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
    o.tex.dispose();
  }, [o]);
  return (
    <group name="RUSH_MIDGROUND">
      <primitive object={o.cutouts} />
      <primitive object={o.drifts} />
      <primitive object={o.candy} />
    </group>
  );
}
