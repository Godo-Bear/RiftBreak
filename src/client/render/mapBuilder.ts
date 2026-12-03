import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapDef, SolidDef } from '../../shared/map/types';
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
  const texSize = quality === 'low' ? 256 : 512;
  const aniso = quality === 'high' ? 8 : quality === 'medium' ? 4 : 1;

  const sets = {
    wall: panelSet('#39424e', 11, texSize, aniso, { panels: 4, accent: '#2fa8ff' }),
    wallDark: panelSet('#262d36', 12, texSize, aniso, { panels: 3 }),
    floor: floorSet(13, texSize, aniso),
    crate: panelSet('#44505c', 14, texSize, aniso, { panels: 3, accent: '#ff7a1a' }),
    metal: panelSet('#2c333c', 15, texSize, aniso, { panels: 2 }),
    barrier: panelSet('#5b6470', 16, texSize, aniso, { panels: 2 }),
  };
  const mats: Record<string, THREE.Material> = {
    floor: std(sets.floor, 0xb8c2cc, 0.85, 0.55),
    pit: std(sets.floor, 0x6f7b88, 0.7, 0.6),
    wall: std(sets.wall, 0xd0d8e0, 0.75, 0.45),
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
    if (s.kind === 'cover' || s.kind === 'coverLow') return s.style === 'rack' ? 'rack' : s.style === 'barrier' ? 'barrier' : 'crate';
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
    if (s.kind === 'reactor') continue; // custom model below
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
  // pit edge warning lights
  for (const z of [-10, 10]) stripGeo.cyan.push(worldBox([-10.5, -0.02, z - 0.06], [10.5, 0.03, z + 0.06]));
  for (const x of [-14, 14]) stripGeo.cyan.push(worldBox([x - 0.06, -0.02, -10], [x + 0.06, 0.03, 10]));
  const stripMats: Record<string, THREE.Material> = { blue: strip(BLUE), orange: strip(ORANGE), cyan: strip(CYAN) };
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

  // ---- overhead structure (visual only, well above play space)
  const girderMat = new THREE.MeshStandardMaterial({ color: 0x1c232b, roughness: 0.6, metalness: 0.8 });
  const girders: THREE.BufferGeometry[] = [];
  for (let z = -40; z <= 40; z += 10) girders.push(worldBox([map.bounds.minX, 13, z - 0.4], [map.bounds.maxX, 14, z + 0.4]));
  for (const x of [-24, -8, 8, 24]) girders.push(worldBox([x - 0.3, 13.2, map.bounds.minZ], [x + 0.3, 13.8, map.bounds.maxZ]));
  root.add(new THREE.Mesh(mergeGeometries(girders, false)!, girderMat));
  // hanging light bars
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xcfe8ff, toneMapped: false });
  const lamps: THREE.BufferGeometry[] = [];
  for (let z = -30; z <= 30; z += 20) for (const x of [-16, 0, 16]) lamps.push(worldBox([x - 2, 12.4, z - 0.12], [x + 2, 12.55, z + 0.12]));
  root.add(new THREE.Mesh(mergeGeometries(lamps, false)!, lampMat));

  // ---- wall displays
  for (const [x, z, rotY, team] of [[0, -27.9 + 4, 0, 0], [0, 27.9 - 4, Math.PI, 1], [-24.02, 9, Math.PI / 2, 2], [24.02, -9, -Math.PI / 2, 2]] as [number, number, number, number][]) {
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), new THREE.MeshBasicMaterial({ map: screenTexture(team, aniso), toneMapped: false }));
    scr.position.set(x, 6.8, z); scr.rotation.y = rotY;
    root.add(scr);
  }

  // ---- spawn pads
  for (const s of map.spawns) {
    const pad = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.9, 32), new THREE.MeshBasicMaterial({ color: s.team === 0 ? BLUE : ORANGE, transparent: true, opacity: 0.55, toneMapped: false, side: THREE.DoubleSide }));
    pad.rotation.x = -Math.PI / 2; pad.position.set(s.pos.x, 0.02, s.pos.z);
    root.add(pad);
  }

  // ---- ammo stations
  const stationRings: THREE.MeshBasicMaterial[] = [];
  for (const st of map.ammoStations) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 0.25, 8), mats.pillar);
    base.position.y = 0.12;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.0, 0.35), mats.crate);
    post.position.y = 0.75;
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x4ff0b0, toneMapped: false, transparent: true, opacity: 0.9 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.04, 6, 24), ringMat);
    ring.rotation.x = Math.PI / 2; ring.position.y = 1.35;
    stationRings.push(ringMat);
    g.add(base, post, ring);
    g.position.set(st.x, st.y, st.z);
    root.add(g);
  }

  // ---- reactor landmark (no collision beyond its box in the MapDef)
  const reactor = new THREE.Group();
  const R = map.reactor!;
  reactor.position.set(R.pos.x, R.pos.y, R.pos.z);
  const metal = mats.reactor;
  const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.0, 0.9, 24), metal); baseRing.position.y = 0.45;
  const coreMat = new THREE.MeshBasicMaterial({ color: 0x9ff2ff, toneMapped: false });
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
  const rings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.09, 8, 40), new THREE.MeshBasicMaterial({ color: i === 1 ? ORANGE : CYAN, toneMapped: false }));
    r.position.y = 1.8 + i * 1.7; r.rotation.x = Math.PI / 2;
    rings.push(r);
  }
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 0.5, 24), metal); cap.position.y = R.height - 0.25;
  reactor.add(baseRing, core, glass, cap, ...cage, ...rings);
  // plasma pool (the hazard) around the reactor base
  const hzd = map.hazards[0];
  const plasmaMat = new THREE.MeshBasicMaterial({ color: 0x38c8ff, transparent: true, opacity: 0.55, toneMapped: false, side: THREE.DoubleSide, depthWrite: false });
  const plasma = new THREE.Mesh(new THREE.RingGeometry(2.3, hzd.radius, 48, 1), plasmaMat);
  plasma.rotation.x = -Math.PI / 2; plasma.position.set(hzd.center.x, hzd.center.y + 0.04, hzd.center.z);
  const plasmaEdge = new THREE.Mesh(new THREE.RingGeometry(hzd.radius - 0.08, hzd.radius + 0.04, 64), new THREE.MeshBasicMaterial({ color: 0xffd34d, toneMapped: false, side: THREE.DoubleSide }));
  plasmaEdge.rotation.x = -Math.PI / 2; plasmaEdge.position.set(hzd.center.x, hzd.center.y + 0.05, hzd.center.z);
  root.add(reactor, plasma, plasmaEdge);

  // ---- lights
  for (const l of map.lights) {
    const pl = new THREE.PointLight(l.color, l.intensity * (quality === 'low' ? 0.8 : 1), l.distance, 1.6);
    pl.position.set(l.pos.x, l.pos.y, l.pos.z);
    root.add(pl);
  }

  return {
    root,
    update(t: number, stations: number[]) {
      rings.forEach((r, i) => { r.rotation.z = t * (0.4 + i * 0.25) * (i % 2 ? -1 : 1); r.position.y = 1.8 + i * 1.7 + Math.sin(t * 1.3 + i) * 0.15; });
      const pulse = 0.75 + 0.25 * Math.sin(t * 3.1);
      coreMat.color.setRGB(0.55 * pulse + 0.2, 0.9 * pulse + 0.1, 1.0);
      plasmaMat.opacity = 0.45 + 0.15 * Math.sin(t * 2.3);
      stations.forEach((cd, i) => { const m = stationRings[i]; if (m) { m.color.set(cd > 0 ? 0x334a40 : 0x4ff0b0); } });
    },
  };
}
