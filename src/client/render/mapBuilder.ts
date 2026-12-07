import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapDef, SolidDef } from '../../shared/map/types';
import { dressMap } from './dressing';
import { buildOutdoor } from './outdoor';
import { worldBox, wedge } from './geometry';
import { floorSet, hazardTexture, panelSet, screenTexture, type TexSet } from './textures';

export interface MapVisual {
  root: THREE.Group;
  /** Called every frame for animated elements (reactor, plasma, stations). */
  update(t: number, stations: number[]): void;
}

const BLUE = 0x2fa8ff, ORANGE = 0xff7a1a, CYAN = 0x7fe3ff;

function std(set: TexSet | null, color: number, rough: number, metal: number, repeat = 1, extra: THREE.MeshStandardMaterialParameters = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
  if (set) {
    m.map = set.map; m.roughnessMap = set.rough; m.bumpMap = set.bump; m.bumpScale = 1.2;
    for (const t of [set.map, set.rough, set.bump]) t.repeat.set(repeat, repeat);
  }
  return m;
}

/**
 * Builds the visual representation of a map from its MapDef. Collision uses the
 * same boxes, so what players see is exactly what blocks them.
 */
export function buildMap(map: MapDef, quality: 'low' | 'medium' | 'high'): MapVisual {
  const root = new THREE.Group();
  const th = map.theme ?? { background: 0x070b11, fog: 0x070b11, fogDensity: 0.009, floor: 0xb8c2cc, wall: 0xd0d8e0, neutral: CYAN, hazard: 0x38c8ff, sky: 'ceiling' as const };
  const texSize = quality === 'low' ? 256 : 512;
  const aniso = quality === 'high' ? 8 : quality === 'medium' ? 4 : 1;
  if (th.sky === 'outdoor' && th.outdoor) {
    // real-world locations have their own renderer (sky, buildings, vehicles, street furniture)
    const o = buildOutdoor(map, th, quality, texSize, aniso);
    root.add(o.root);
    const crate = new THREE.MeshStandardMaterial({ color: 0x4f5a3a, roughness: 0.8, metalness: 0.2 });
    const base = new THREE.MeshStandardMaterial({ color: 0x3a3e42, roughness: 0.6, metalness: 0.6 });
    const rings = addCommon(root, map, quality, base, crate, 0.3);
    return {
      root,
      update(t: number, stations: number[]) { o.update(t); stations.forEach((cd, i) => rings[i]?.color.set(cd > 0 ? 0x334a40 : 0x4ff0b0)); },
    };
  }
  const dressing = dressMap(map, th, quality, aniso);

  const sets = {
    wall: panelSet('#39424e', 11, texSize, aniso, { panels: 4, accent: '#2fa8ff' }),
    wallDark: panelSet('#262d36', 12, texSize, aniso, { panels: 3 }),
    floor: floorSet(13, texSize, aniso),
    crate: panelSet('#44505c', 14, texSize, aniso, { panels: 3, accent: '#ff7a1a' }),
    metal: panelSet('#2c333c', 15, texSize, aniso, { panels: 2 }),
    barrier: panelSet('#5b6470', 16, texSize, aniso, { panels: 2 }),
  };
  const mats: Record<string, THREE.Material> = {
    floor: std(sets.floor, th.floor, 0.85, 0.55),
    pit: std(sets.floor, new THREE.Color(th.floor).multiplyScalar(0.6).getHex(), 0.7, 0.6),
    wall: std(sets.wall, th.wall, 0.75, 0.45),
    tank: new THREE.MeshStandardMaterial({ color: 0xbfe9ff, roughness: 0.15, metalness: 0.3, emissive: new THREE.Color(th.neutral).multiplyScalar(0.35) }),
    outer: std(sets.wallDark, 0xb0b8c0, 0.8, 0.4),
    crate: std(sets.crate, 0xc8d0d8, 0.6, 0.55),
    rack: std(sets.metal, 0x9aa4b0, 0.45, 0.75, 1, { emissive: new THREE.Color(0x0a1a28) }),
    barrier: std(sets.barrier, 0xc0c4c8, 0.9, 0.2),
    walkway: std(sets.metal, 0xa8b2bc, 0.55, 0.7),
    pillar: std(sets.metal, 0x8a949e, 0.5, 0.8),
    rail: new THREE.MeshStandardMaterial({ color: 0x55606c, roughness: 0.35, metalness: 0.9 }),
    reactor: new THREE.MeshStandardMaterial({ color: 0x3a4652, roughness: 0.3, metalness: 0.9 }),
  };
  const pick = (s: SolidDef): string => {
    if (s.kind === 'floor') return s.style === 'pit' ? 'pit' : 'floor';
    if (s.kind === 'wall') return s.style === 'outer' ? 'outer' : 'wall';
    if (s.kind === 'cover' || s.kind === 'coverLow') return s.style === 'rack' ? 'rack' : s.style === 'barrier' ? 'barrier' : s.style === 'tank' ? 'tank' : 'crate';
    if (s.kind === 'walkway') return 'walkway';
    if (s.kind === 'pillar') return 'pillar';
    if (s.kind === 'rail') return 'rail';
    return 'reactor';
  };

  // ---- merged static geometry, one mesh per material (few draw calls)
  const groups = new Map<string, THREE.BufferGeometry[]>();
  // boxes are indexed, ramps are not: normalise so they can be merged into one draw call
  const add = (k: string, g: THREE.BufferGeometry) => { if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(g.index ? g.toNonIndexed() : g); };
  for (const s of map.solids) {
    if (s.kind === 'reactor' || dressing.handles(s)) continue; // custom models below / in the dressing layer
    const k = pick(s);
    const tile = k === 'crate' || k === 'rack' || k === 'barrier' ? 2.5 : k === 'floor' || k === 'pit' ? 4 : 6;
    add(k, worldBox(s.min, s.max, tile));
  }
  for (const r of map.ramps) add(Math.min(r.y0, r.y1) < -1 ? 'pit' : 'walkway', wedge(r.minX, r.maxX, r.minZ, r.maxZ, r.axis, r.y0, r.y1, 3));
  for (const [k, list] of groups) {
    const g = mergeGeometries(list, false)!;
    const mesh = new THREE.Mesh(g, mats[k]);
    mesh.receiveShadow = true;
    mesh.castShadow = quality === 'high' && k !== 'floor' && k !== 'pit' && k !== 'outer';
    mesh.name = `map_${k}`;
    root.add(mesh);
  }

  // ---- energy lighting: emissive strips (blue on the Vanguard half, orange on the Spectre half)
  const strip = (color: number) => new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const stripGeo: Record<string, THREE.BufferGeometry[]> = { blue: [], orange: [], cyan: [] };
  const teamCol = (z: number) => (z < 0 ? 'blue' : 'orange');
  for (const s of map.solids) {
    if (s.kind === 'wall' && s.style === 'separator') {
      // floor-level light strip along the chamber-facing faces
      const cz = (s.min[2] + s.max[2]) / 2;
      const w = s.max[0] - s.min[0], d = s.max[2] - s.min[2];
      if (w > d) for (const z of [s.min[2] - 0.03, s.max[2] + 0.03]) stripGeo[teamCol(cz)].push(worldBox([s.min[0] + 0.2, 0.12, z - 0.02], [s.max[0] - 0.2, 0.2, z + 0.02]));
      else for (const x of [s.min[0] - 0.03, s.max[0] + 0.03]) {
        stripGeo.blue.push(worldBox([x - 0.02, 0.12, Math.max(s.min[2] + 0.2, s.min[2])], [x + 0.02, 0.2, Math.min(0, s.max[2]) - 0.01]));
        if (s.max[2] > 0) stripGeo.orange.push(worldBox([x - 0.02, 0.12, Math.max(0, s.min[2]) + 0.01], [x + 0.02, 0.2, s.max[2] - 0.2]));
      }
      // vertical accent on long wall faces
      if (w > d && w > 6) for (const z of [s.min[2] - 0.03, s.max[2] + 0.03]) {
        const xm = (s.min[0] + s.max[0]) / 2;
        stripGeo[teamCol(cz)].push(worldBox([xm - 0.06, 0.6, z - 0.02], [xm + 0.06, 6.5, z + 0.02]));
      }
    }
    if (s.kind === 'walkway') {
      // underside / edge trims
      const zc = (s.min[2] + s.max[2]) / 2;
      const col = s.style === 'bridge' ? 'cyan' : teamCol(zc) === 'blue' && Math.abs(zc) > 1 ? 'blue' : 'cyan';
      stripGeo[col].push(worldBox([s.min[0], s.min[1] - 0.06, s.min[2] - 0.02], [s.max[0], s.min[1], s.min[2] + 0.04]));
      stripGeo[col].push(worldBox([s.min[0], s.min[1] - 0.06, s.max[2] - 0.04], [s.max[0], s.min[1], s.max[2] + 0.02]));
    }
    if (s.kind === 'rail') stripGeo.cyan.push(worldBox([s.min[0], s.max[1], s.min[2]], [s.max[0], s.max[1] + 0.05, s.max[2]]));
    if (s.kind === 'cover' && s.style === 'rack') {
      // server rack status lights
      for (let i = 0; i < 5; i++) {
        const y = 0.4 + i * ((s.max[1] - 0.6) / 5);
        stripGeo[i % 2 ? 'cyan' : teamCol(s.min[2])].push(worldBox([s.min[0] + 0.15, y, s.min[2] - 0.02], [s.max[0] - 0.15, y + 0.05, s.min[2]]));
        stripGeo[i % 2 ? 'cyan' : teamCol(s.min[2])].push(worldBox([s.min[0] + 0.15, y, s.max[2]], [s.max[0] - 0.15, y + 0.05, s.max[2] + 0.02]));
      }
    }
  }
  // edge warning lights around every sunken area (pit / trench / channel lip at floor level)
  for (const s of map.solids) if (s.kind === 'floor' && s.style === 'pit') {
    const [x0, , z0] = s.min, [x1, , z1] = s.max;
    for (const z of [z0, z1]) stripGeo.cyan.push(worldBox([x0, -0.02, z - 0.06], [x1, 0.03, z + 0.06]));
    for (const x of [x0, x1]) stripGeo.cyan.push(worldBox([x - 0.06, -0.02, z0], [x + 0.06, 0.03, z1]));
  }
  // tank glow bands
  for (const s of map.solids) if (s.style === 'tank') for (const y of [0.5, s.max[1] - 0.4]) stripGeo.cyan.push(worldBox([s.min[0] - 0.03, y, s.min[2] - 0.03], [s.max[0] + 0.03, y + 0.08, s.max[2] + 0.03]));
  const stripMats: Record<string, THREE.Material> = { blue: strip(BLUE), orange: strip(ORANGE), cyan: strip(th.neutral) };
  for (const [k, list] of Object.entries(stripGeo)) {
    if (!list.length) continue;
    root.add(new THREE.Mesh(mergeGeometries(list, false)!, stripMats[k]));
  }

  // ---- hazard stripes on low barriers and the pit lip
  const hz = hazardTexture(aniso);
  hz.repeat.set(1, 1);
  const hazMat = new THREE.MeshStandardMaterial({ map: hz, roughness: 0.8, metalness: 0.2 });
  const hazList: THREE.BufferGeometry[] = [];
  for (const s of map.solids) if (s.kind === 'coverLow' && s.style === 'barrier') hazList.push(worldBox([s.min[0] - 0.01, s.max[1] - 0.18, s.min[2] - 0.01], [s.max[0] + 0.01, s.max[1] + 0.01, s.max[2] + 0.01], 1));
  if (hazList.length) root.add(new THREE.Mesh(mergeGeometries(hazList, false)!, hazMat));

  const B = map.bounds;
  if (th.sky === 'ceiling') {
    // ---- overhead structure (visual only, well above play space)
    const top = Math.max(...map.solids.filter((s) => s.kind === 'wall').map((s) => s.max[1]), 10) + 1;
    const girderMat = new THREE.MeshStandardMaterial({ color: 0x1c232b, roughness: 0.6, metalness: 0.8 });
    const girders: THREE.BufferGeometry[] = [];
    for (let z = B.minZ + 6; z <= B.maxZ - 6; z += 10) girders.push(worldBox([B.minX, top, z - 0.4], [B.maxX, top + 1, z + 0.4]));
    for (let x = B.minX + 8; x <= B.maxX - 8; x += 16) girders.push(worldBox([x - 0.3, top + 0.2, B.minZ], [x + 0.3, top + 0.8, B.maxZ]));
    root.add(new THREE.Mesh(mergeGeometries(girders, false)!, girderMat));
    // hanging light bars
    const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xcfe8ff).lerp(new THREE.Color(th.neutral), 0.25), toneMapped: false });
    const lamps: THREE.BufferGeometry[] = [];
    for (let z = B.minZ + 12; z <= B.maxZ - 12; z += 20) for (const x of [B.minX / 2, 0, B.maxX / 2]) lamps.push(worldBox([x - 2, top - 0.6, z - 0.12], [x + 2, top - 0.45, z + 0.12]));
    root.add(new THREE.Mesh(mergeGeometries(lamps, false)!, lampMat));
  } else {
    // ---- open space: a starfield and a distant planet
    const n = quality === 'low' ? 500 : 1400, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = 200 + Math.random() * 40;
      const sq = Math.sqrt(1 - u * u);
      pos[i * 3] = Math.cos(a) * sq * r; pos[i * 3 + 1] = u * r * 0.8 + 10; pos[i * 3 + 2] = Math.sin(a) * sq * r;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    root.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 1.3, sizeAttenuation: false, fog: false })));
    // platform undersides glow so the decks read against the void
    const under: THREE.BufferGeometry[] = [];
    for (const s of map.solids) if (s.kind === 'floor') under.push(worldBox([s.min[0] + 0.5, s.min[1] - 0.05, s.min[2] + 0.5], [s.max[0] - 0.5, s.min[1], s.max[2] - 0.5]));
    if (under.length) root.add(new THREE.Mesh(mergeGeometries(under, false)!, new THREE.MeshBasicMaterial({ color: new THREE.Color(th.neutral).multiplyScalar(0.35), toneMapped: false })));
  }

  // ---- wall displays
  for (const sc of map.screens ?? []) {
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), new THREE.MeshBasicMaterial({ map: screenTexture(sc.team, aniso), toneMapped: false }));
    scr.position.set(sc.pos.x, sc.pos.y, sc.pos.z); scr.rotation.y = sc.rotY;
    root.add(scr);
  }

  const stationRings = addCommon(root, map, quality, mats.pillar, mats.crate);

  // ---- landmark (reactor or antenna; collision is the box in the MapDef)
  const rings: THREE.Mesh[] = [];
  const coreMat = new THREE.MeshBasicMaterial({ color: 0x9ff2ff, toneMapped: false });
  const R = map.reactor;
  if (R) {
    const lm = new THREE.Group();
    lm.position.set(R.pos.x, R.pos.y, R.pos.z);
    const metal = mats.reactor;
    if (R.style === 'antenna') {
      coreMat.color.setHex(th.neutral);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(R.radius * 0.55, R.radius, R.height, 8), metal); mast.position.y = R.height / 2;
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, R.height + 30, 8, 1, true), coreMat); beam.position.y = (R.height + 30) / 2;
      const dish = new THREE.Mesh(new THREE.SphereGeometry(3.2, 24, 10, 0, Math.PI * 2, 0, Math.PI / 3), metal);
      dish.position.y = R.height + 0.4; dish.rotation.x = Math.PI;
      lm.add(mast, beam, dish);
      for (let i = 0; i < 3; i++) {
        const r = new THREE.Mesh(new THREE.TorusGeometry(R.radius + 0.9 + i * 0.6, 0.07, 8, 40), new THREE.MeshBasicMaterial({ color: i === 1 ? 0xffd34d : th.neutral, toneMapped: false }));
        r.position.y = 1.8 + i * 1.7; r.rotation.x = Math.PI / 2;
        rings.push(r);
      }
      lm.add(...rings);
    } else {
      const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.0, 0.9, 24), metal); baseRing.position.y = 0.45;
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, R.height + 4, 20, 1, true), coreMat); core.position.y = (R.height + 4) / 2;
      const glass = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, R.height - 1, 24, 1, true),
        new THREE.MeshStandardMaterial({ color: 0x66d8ff, transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0.1, emissive: new THREE.Color(0x0c4a66), side: THREE.DoubleSide, depthWrite: false }));
      glass.position.y = 0.9 + (R.height - 1) / 2;
      const cage: THREE.Mesh[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.22, R.height - 0.6, 0.22), metal);
        bar.position.set(Math.cos(a) * 1.95, 0.9 + (R.height - 0.6) / 2, Math.sin(a) * 1.95);
        cage.push(bar);
      }
      for (let i = 0; i < 3; i++) {
        const r = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.09, 8, 40), new THREE.MeshBasicMaterial({ color: i === 1 ? ORANGE : CYAN, toneMapped: false }));
        r.position.y = 1.8 + i * 1.7; r.rotation.x = Math.PI / 2;
        rings.push(r);
      }
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 0.5, 24), metal); cap.position.y = R.height - 0.25;
      lm.add(baseRing, core, glass, cap, ...cage, ...rings);
    }
    root.add(lm);
  }
  // ---- hazard pools (plasma, coolant, molten metal) in the theme's hazard colour
  const plasmaMat = new THREE.MeshBasicMaterial({ color: th.hazard, transparent: true, opacity: 0.55, toneMapped: false, side: THREE.DoubleSide, depthWrite: false });
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0xffd34d, toneMapped: false, side: THREE.DoubleSide });
  for (const hzd of dressing.liquids ? [] : map.hazards) {
    const ringed = R && Math.hypot(R.pos.x - hzd.center.x, R.pos.z - hzd.center.z) < 0.5;
    const pool = new THREE.Mesh(ringed ? new THREE.RingGeometry(2.3, hzd.radius, 48, 1) : new THREE.CircleGeometry(hzd.radius, 48), plasmaMat);
    pool.rotation.x = -Math.PI / 2; pool.position.set(hzd.center.x, hzd.center.y + 0.04, hzd.center.z);
    const edge = new THREE.Mesh(new THREE.RingGeometry(hzd.radius - 0.08, hzd.radius + 0.04, 64), edgeMat);
    edge.rotation.x = -Math.PI / 2; edge.position.set(hzd.center.x, hzd.center.y + 0.05, hzd.center.z);
    root.add(pool, edge);
  }

  root.add(dressing.root);

  return {
    root,
    update(t: number, stations: number[]) {
      dressing.update(t);
      rings.forEach((r, i) => { r.rotation.z = t * (0.4 + i * 0.25) * (i % 2 ? -1 : 1); r.position.y = 1.8 + i * 1.7 + Math.sin(t * 1.3 + i) * 0.15; });
      if (R?.style !== 'antenna') { const pulse = 0.75 + 0.25 * Math.sin(t * 3.1); coreMat.color.setRGB(0.55 * pulse + 0.2, 0.9 * pulse + 0.1, 1.0); }
      plasmaMat.opacity = 0.45 + 0.15 * Math.sin(t * 2.3);
      stations.forEach((cd, i) => { const m = stationRings[i]; if (m) { m.color.set(cd > 0 ? 0x334a40 : 0x4ff0b0); } });
    },
  };
}

/** Spawn pads, ammo stations and the map's point lights (shared by every renderer). Returns the station rings. */
function addCommon(root: THREE.Group, map: MapDef, quality: 'low' | 'medium' | 'high', baseMat: THREE.Material, postMat: THREE.Material, padOpacity = 0.55) {
  for (const s of map.spawns) {
    const pad = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.9, 32), new THREE.MeshBasicMaterial({ color: s.team === 0 ? BLUE : ORANGE, transparent: true, opacity: padOpacity, toneMapped: false, side: THREE.DoubleSide, depthWrite: false }));
    pad.rotation.x = -Math.PI / 2; pad.position.set(s.pos.x, s.pos.y + 0.02, s.pos.z);
    root.add(pad);
  }
  const stationRings: THREE.MeshBasicMaterial[] = [];
  for (const st of map.ammoStations) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 0.25, 8), baseMat);
    base.position.y = 0.12;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.0, 0.35), postMat);
    post.position.y = 0.75;
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x4ff0b0, toneMapped: false, transparent: true, opacity: 0.9 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.04, 6, 24), ringMat);
    ring.rotation.x = Math.PI / 2; ring.position.y = 1.35;
    stationRings.push(ringMat);
    g.add(base, post, ring);
    g.position.set(st.x, st.y, st.z);
    root.add(g);
  }
  for (const l of map.lights) {
    const pl = new THREE.PointLight(l.color, l.intensity * (quality === 'low' ? 0.8 : 1), l.distance, 1.6);
    pl.position.set(l.pos.x, l.pos.y, l.pos.z);
    root.add(pl);
  }
  return stationRings;
}
