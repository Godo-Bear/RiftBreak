import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapDef, MapTheme, OutdoorLight, RampDef, SolidDef } from '../../shared/map/types';
import { worldBox, wedge } from './geometry';
import { applyModelSlots, type SlotPlacement } from './modelSlots';
import { glowTexture } from './textures';
import { fenceTexture, graffitiTexture, leavesTexture, signTexture, urbanTex, type UrbanSurface } from './urbanTex';

/**
 * Renderer for real-world outdoor maps (city, park, street). Every collision box in the MapDef is drawn
 * as the thing it stands for - a car, a bus, a jersey barrier, a tree trunk, a ruined brick wall - built
 * from primitives and procedural textures, then merged per prop kind and material to keep draw calls low.
 * Around the play space: a sky dome with sun and clouds, a skyline or houses, and ground to the horizon.
 *
 * These are procedural stand-ins, not authored models: each prop kind can be swapped for a .glb
 * dropped into public/models (see modelSlots.ts and docs/ASSETS.md).
 */
export interface OutdoorVisual { root: THREE.Group; update(t: number): void }

type Geo = THREE.BufferGeometry;
type Quality = 'low' | 'medium' | 'high';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** Materials that take a per-vertex tint (car paint, plastics, leaves, painted lines). */
const TINTED = new Set(['paint', 'plastic', 'leaves', 'roadPaint', 'plasterTint', 'cloth']);
const ATTRS = ['position', 'normal', 'uv'];

/** Geometry batches: group (prop kind) -> material -> geometries in world space. */
class Batches {
  readonly groups = new Map<string, Map<string, Geo[]>>();
  add(group: string, mat: string, g: Geo, m?: THREE.Matrix4, color = 0xffffff) {
    const geo = g.index ? g.toNonIndexed() : g;
    if (m) geo.applyMatrix4(m);
    for (const k of Object.keys(geo.attributes)) if (!ATTRS.includes(k)) geo.deleteAttribute(k);
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    if (TINTED.has(mat)) {
      const n = geo.getAttribute('position').count, c = new THREE.Color(color), a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
      geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
    }
    let gm = this.groups.get(group);
    if (!gm) this.groups.set(group, gm = new Map());
    let list = gm.get(mat);
    if (!list) gm.set(mat, list = []);
    list.push(geo);
  }
}

const M4 = new THREE.Matrix4(), Q4 = new THREE.Quaternion(), E4 = new THREE.Euler(), S4 = new THREE.Vector3(), P4 = new THREE.Vector3();
function mat(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(P4.set(x, y, z), Q4.setFromEuler(E4.set(rx, ry, rz, 'YXZ')), S4.set(sx, sy, sz));
}

/**
 * A local drawing frame for one prop: origin at the bottom centre of its collision box, X along its long
 * axis. All sizes are in metres in that frame.
 */
interface Kit {
  box(m: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, o?: { rx?: number; ry?: number; rz?: number; c?: number }): void;
  cyl(m: string, x: number, y: number, z: number, r0: number, r1: number, h: number, o?: { seg?: number; rx?: number; ry?: number; rz?: number; c?: number; open?: boolean }): void;
  ball(m: string, x: number, y: number, z: number, r: number, o?: { sx?: number; sy?: number; sz?: number; c?: number; detail?: number }): void;
  torus(m: string, x: number, y: number, z: number, r: number, tube: number, o?: { arc?: number; rx?: number; ry?: number; rz?: number; c?: number }): void;
  geo(m: string, g: Geo, x: number, y: number, z: number, o?: { rx?: number; ry?: number; rz?: number; c?: number }): void;
}

function kit(b: Batches, group: string, cx: number, y0: number, cz: number, rot: number): Kit {
  const base = mat(cx, y0, cz, rot);
  const put = (m: string, g: Geo, local: THREE.Matrix4, c?: number) => b.add(group, m, g, M4.multiplyMatrices(base, local), c);
  return {
    box: (m, x, y, z, sx, sy, sz, o = {}) => put(m, new THREE.BoxGeometry(sx, sy, sz), mat(x, y + sy / 2, z, o.ry ?? 0, o.rx ?? 0, o.rz ?? 0), o.c),
    cyl: (m, x, y, z, r0, r1, h, o = {}) => put(m, new THREE.CylinderGeometry(r0, r1, h, o.seg ?? 10, 1, o.open ?? false), mat(x, y, z, o.ry ?? 0, o.rx ?? 0, o.rz ?? 0), o.c),
    ball: (m, x, y, z, r, o = {}) => put(m, new THREE.IcosahedronGeometry(r, o.detail ?? 1), mat(x, y, z, 0, 0, 0, o.sx ?? 1, o.sy ?? 1, o.sz ?? 1), o.c),
    torus: (m, x, y, z, r, tube, o = {}) => put(m, new THREE.TorusGeometry(r, tube, 6, 18, o.arc ?? Math.PI * 2), mat(x, y, z, o.ry ?? 0, o.rx ?? 0, o.rz ?? 0), o.c),
    geo: (m, g, x, y, z, o = {}) => put(m, g, mat(x, y, z, o.ry ?? 0, o.rx ?? 0, o.rz ?? 0), o.c),
  };
}

// ------------------------------------------------------------------ small canvas textures
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

/** Equirectangular sky: zenith -> horizon gradient, sun glow and clouds. */
function skyTexture(L: OutdoorLight, fog: number, seed: number) {
  const W = 1024, H = 512, r = rng(seed);
  return canvasTex(W, H, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, hex(L.skyTop)); gr.addColorStop(0.47, hex(L.skyHorizon)); gr.addColorStop(0.53, hex(fog)); gr.addColorStop(1, hex(fog));
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // sun glow at its azimuth / elevation (SphereGeometry: u = atan2(z, -x) / 2pi, v from the top)
    const d = new THREE.Vector3(...L.sunDir).normalize();
    let u = Math.atan2(d.z, -d.x) / (Math.PI * 2); if (u < 0) u += 1;
    const sx = u * W, sy = (Math.acos(d.y) / Math.PI) * H;
    for (const ox of [-W, 0, W]) {
      const sg = g.createRadialGradient(sx + ox, sy, 0, sx + ox, sy, 260);
      sg.addColorStop(0, 'rgba(255,244,220,0.85)'); sg.addColorStop(0.15, `${hex(L.sun)}88`); sg.addColorStop(1, 'rgba(255,220,180,0)');
      g.fillStyle = sg; g.fillRect(sx + ox - 260, sy - 260, 520, 520);
    }
    // clouds: soft clusters in a band above the horizon, darker underneath
    const n = Math.round(40 + L.clouds * 160);
    for (let i = 0; i < n; i++) {
      const cx = r() * W, cy = 60 + Math.pow(r(), 0.7) * 180, w = 30 + r() * 120 * (0.6 + L.clouds), h = w * (0.18 + r() * 0.15);
      const grey = Math.round(255 - L.clouds * 70 - r() * 30);
      for (let k = 0; k < 6; k++) {
        const px = cx + (r() - 0.5) * w, py = cy + (r() - 0.5) * h * 0.8, pr = h * (0.6 + r() * 0.8);
        for (const ox of [-W, 0, W]) {
          const cg = g.createRadialGradient(px + ox, py, 0, px + ox, py, pr * 1.6);
          cg.addColorStop(0, `rgba(${grey},${grey},${grey + 5},${0.35 + L.clouds * 0.3})`); cg.addColorStop(1, `rgba(${grey},${grey},${grey},0)`);
          g.fillStyle = cg; g.fillRect(px + ox - pr * 1.6, py - pr * 1.6, pr * 3.2, pr * 3.2);
        }
      }
    }
  });
}

function fireTexture() {
  return canvasTex(64, 128, (g) => {
    const gr = g.createRadialGradient(32, 100, 2, 32, 90, 60);
    gr.addColorStop(0, 'rgba(255,240,180,1)'); gr.addColorStop(0.3, 'rgba(255,160,50,0.9)'); gr.addColorStop(0.7, 'rgba(200,60,10,0.4)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(32, 0); g.quadraticCurveTo(64, 70, 50, 128); g.lineTo(14, 128); g.quadraticCurveTo(0, 70, 32, 0); g.fill();
  });
}

/** Lines for a basketball court (16 x 16, hoops on the z ends). */
function courtLines() {
  return canvasTex(512, 512, (g) => {
    g.clearRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(235,235,225,0.85)'; g.lineWidth = 6;
    g.strokeRect(8, 8, 496, 496);
    g.beginPath(); g.moveTo(8, 256); g.lineTo(504, 256); g.stroke();
    g.beginPath(); g.arc(256, 256, 56, 0, Math.PI * 2); g.stroke();
    for (const [y, dir] of [[8, 1], [504, -1]] as const) {
      g.strokeRect(186, dir > 0 ? y : y - 150, 140, 150);
      g.beginPath(); g.arc(256, y + dir * 150, 56, dir > 0 ? 0 : Math.PI, dir > 0 ? Math.PI : Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(256, y + dir * 40, 200, dir > 0 ? 0.12 : Math.PI + 0.12, dir > 0 ? Math.PI - 0.12 : Math.PI * 2 - 0.12); g.stroke();
    }
  });
}

function posterTexture(seed: number) {
  const r = rng(seed);
  const pal = [['#1e4d8c', '#ffd166'], ['#8c1e3a', '#f1faee'], ['#2a6f4e', '#fefae0']][Math.floor(r() * 3)];
  const lines = [['CITY', 'TRANSIT'], ['SUMMER', 'SALE'], ['MISSING', 'CAT'], ['CONCERT', 'SAT 9PM']][Math.floor(r() * 4)];
  return canvasTex(128, 256, (g) => {
    g.fillStyle = pal[0]; g.fillRect(0, 0, 128, 256);
    g.fillStyle = pal[1]; g.font = "bold 26px 'Arial Black', sans-serif"; g.textAlign = 'center';
    g.fillText(lines[0], 64, 70); g.fillText(lines[1], 64, 104);
    g.beginPath(); g.arc(64, 175, 38, 0, Math.PI * 2); g.fill();
  });
}

// ------------------------------------------------------------------ the builder
export function buildOutdoor(map: MapDef, th: MapTheme, quality: Quality, texSize: number, aniso: number): OutdoorVisual {
  const root = new THREE.Group();
  const L = th.outdoor!;
  const style = th.style ?? 'city';
  const R = rng(map.id.length * 977 + map.solids.length);
  const b = new Batches();
  const tex = (k: UrbanSurface) => urbanTex(k, texSize, aniso);
  const animated: ((t: number) => void)[] = [];
  const fires: THREE.Vector3[] = [];
  const slots = new Map<string, SlotPlacement[]>();
  const slot = (kind: string, p: SlotPlacement) => { if (!slots.has(kind)) slots.set(kind, []); slots.get(kind)!.push(p); };

  // ---- materials
  const surf = (k: UrbanSurface, color = 0xffffff, rough = 0.92, metal = 0, extra: THREE.MeshStandardMaterialParameters = {}) => {
    const t = tex(k);
    return new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 0.9, color, roughness: rough, metalness: metal, ...extra });
  };
  const leaves = leavesTexture(aniso, style === 'park' ? [72, 104, 44] : [84, 92, 46]);
  leaves.wrapS = leaves.wrapT = THREE.RepeatWrapping;
  const mats: Record<string, THREE.Material> = {
    asphalt: surf('asphalt'), paving: surf('paving'), concrete: surf('concrete'), concreteDark: surf('concrete', 0x8a8780),
    grass: surf('grass', 0xffffff, 1), dirt: surf('dirt'), rubber: surf('rubber'), court: surf('court'),
    brick: surf('brick'), brickDark: surf('brickDark'), plaster: surf('plaster'), plasterBlue: surf('plasterBlue'),
    plasterTint: surf('plaster', 0xffffff, 0.92, 0, { vertexColors: true }),
    facadeBrick: surf('facadeBrick'), facadePlaster: surf('facadePlaster'), facadeConcrete: surf('facadeConcrete'),
    wood: surf('wood', 0xffffff, 0.85), rust: surf('rust', 0xffffff, 0.8, 0.35), corrugated: surf('corrugated', 0xffffff, 0.7, 0.4),
    shutter: surf('shutter', 0xffffff, 0.6, 0.5), roof: surf('roof'),
    tiles: surf('paving', 0xd8d4cc),
    paint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.45 }),
    plastic: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05 }),
    cloth: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, map: tex('dirt').map }),
    glass: new THREE.MeshStandardMaterial({ color: 0x46596a, roughness: 0.12, metalness: 0.55 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9, metalness: 0.1 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.95 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x7c8288, roughness: 0.45, metalness: 0.8 }),
    metalDark: new THREE.MeshStandardMaterial({ color: 0x34383c, roughness: 0.5, metalness: 0.7 }),
    bark: new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 1, map: tex('wood').map }),
    leaves: new THREE.MeshStandardMaterial({ vertexColors: true, map: leaves, roughness: 0.95, side: THREE.DoubleSide }),
    sand: new THREE.MeshStandardMaterial({ color: 0xb8a27a, roughness: 1, map: tex('dirt').map }),
    roadPaint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    puddle: new THREE.MeshStandardMaterial({ color: 0x1a1d20, roughness: 0.04, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    lamp: new THREE.MeshBasicMaterial({ color: L.lampsOn ? 0xffd9a0 : 0x8a8a80, toneMapped: !L.lampsOn }),
    lightW: new THREE.MeshStandardMaterial({ color: 0xcfcab8, roughness: 0.2, metalness: 0.3 }),
    lightR: new THREE.MeshStandardMaterial({ color: 0x8a1a12, roughness: 0.3 }),
    net: new THREE.MeshStandardMaterial({ map: fenceTexture(aniso), transparent: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6 }),
    glassClear: new THREE.MeshStandardMaterial({ color: 0x9fb4c0, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.3, depthWrite: false }),
  };

  // ---- ground beyond the walls, out to the fog
  const outerGround = style === 'park' ? 'grass' : 'asphalt';
  b.add('world', outerGround, worldBox([-340, -0.08, -340], [340, -0.03, 340], tex(outerGround).tile));

  // ---------------------------------------------------------------- structure: floors, walls, walkways
  const floorMat: Record<string, [string, UrbanSurface]> = {
    asphalt: ['asphalt', 'asphalt'], lot: ['asphalt', 'asphalt'], sidewalk: ['paving', 'paving'], path: ['paving', 'paving'], interior: ['concreteDark', 'concrete'],
    tiles: ['tiles', 'paving'], grass: ['grass', 'grass'], rubber: ['rubber', 'rubber'], court: ['court', 'court'], bowl: ['concrete', 'concrete'], deck: ['concrete', 'concrete'],
  };
  const FACADES: UrbanSurface[] = ['facadeBrick', 'facadePlaster', 'facadeConcrete'];
  const SHOP_COLORS = [0x6f8796, 0x9a6b52, 0x7d8a5a, 0xa89a80, 0x7a5a6e, 0x5f7f78];
  const SIGNS = ['CORNER MART', 'NOODLE BAR', 'PAWN & LOAN', 'LAUNDROMAT', 'PHARMACY', 'BARBER', 'USED BOOKS', 'PIZZA SLICE', 'HARDWARE', 'CAFE 24'];
  let signN = 0;
  const signs: { text: string; x: number; y: number; z: number; ry: number; w: number }[] = [];
  const graffiti: { x: number; y: number; z: number; ry: number; s: number }[] = [];

  /** Which face of a thin wall looks toward the map centre: returns [axis, sign]. */
  const innerFace = (s: SolidDef): ['x' | 'z', number] => {
    const w = s.max[0] - s.min[0], d = s.max[2] - s.min[2];
    if (w < d) return ['x', (s.min[0] + s.max[0]) / 2 > 0 ? -1 : 1];
    return ['z', (s.min[2] + s.max[2]) / 2 > 0 ? -1 : 1];
  };

  for (const s of map.solids) {
    const [x0, y0, z0] = s.min, [x1, y1, z1] = s.max;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0, h = y1 - y0;
    const st = s.style ?? '';
    if (s.kind === 'floor') {
      const [m, t] = floorMat[st] ?? ['concrete', 'concrete'];
      b.add('ground', m, worldBox(s.min, s.max, tex(t).tile));
      if (st === 'sidewalk') { // kerb edge stones on the road side
        const [ax, sg] = innerFace(s);
        if (ax === 'x') { const x = sg < 0 ? x0 : x1; b.add('ground', 'concrete', worldBox([x - 0.12, 0, z0], [x + 0.02, y1 + 0.005, z1], 2)); }
      }
      if (st === 'court') {
        const lines = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.4, d - 0.4), new THREE.MeshStandardMaterial({ map: courtLines(), transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }));
        lines.rotation.x = -Math.PI / 2; lines.position.set(cx, y1 + 0.005, cz); root.add(lines);
      }
      continue;
    }
    if (s.kind === 'wall' && st === 'facade') {
      // perimeter: a row of buildings of different heights and finishes
      const [ax] = innerFace(s);
      const len = ax === 'x' ? d : w;
      let p = 0;
      while (p < len - 0.01) {
        const seg = Math.min(len - p, 9 + R() * 9);
        const top = y1 + R() * (style === 'street' ? 12 : 9);
        const fm = FACADES[Math.floor(R() * 3)];
        const mn = ax === 'x' ? [x0, y0, z0 + p] : [x0 + p, y0, z0], mx = ax === 'x' ? [x1, top, z0 + p + seg] : [x0 + p + seg, top, z1];
        b.add('walls', fm, worldBox(mn, mx, 6));
        // cornice and a pilaster at the party wall (a few cm proud of the face)
        b.add('walls', 'concrete', worldBox([mn[0] - 0.06, top - 0.5, mn[2] - 0.06], [mx[0] + 0.06, top, mx[2] + 0.06], 2));
        b.add('walls', 'concrete', worldBox(ax === 'x' ? [x0 - 0.05, y0, mn[2] - 0.2] : [mn[0] - 0.2, y0, z0 - 0.05], ax === 'x' ? [x1 + 0.05, top - 0.5, mn[2] + 0.2] : [mn[0] + 0.2, top - 0.5, z1 + 0.05], 2));
        // rooftop clutter (water tanks, vents) well above the play space
        if (R() < 0.6) { const k = kit(b, 'walls', (mn[0] + mx[0]) / 2, top, (mn[2] + mx[2]) / 2, 0); R() < 0.5 ? k.cyl('rust', 0, 1.6, 0, 1.1, 1.1, 2.2, { seg: 12 }) : k.box('metalDark', 0, 0, 0, 2, 1.2, 1.4); }
        // shop band at street level
        if (style === 'street' || (style === 'city' && R() < 0.5)) {
          const [, sg] = innerFace(s);
          const fx = ax === 'x' ? (sg > 0 ? x1 : x0) + sg * 0.04 : 0, fz = ax === 'z' ? (sg > 0 ? z1 : z0) + sg * 0.04 : 0;
          const a0 = p + 1, a1 = p + seg - 1;
          if (a1 - a0 > 2.5) {
            const band = ax === 'x' ? worldBox([fx - 0.03, 0, z0 + a0], [fx + 0.03, 3.2, z0 + a1], 3) : worldBox([x0 + a0, 0, fz - 0.03], [x0 + a1, 3.2, fz + 0.03], 3);
            b.add('walls', style === 'city' ? 'shutter' : 'plasterTint', band, undefined, SHOP_COLORS[Math.floor(R() * SHOP_COLORS.length)]);
            const mid = (a0 + a1) / 2;
            signs.push({ text: SIGNS[signN++ % SIGNS.length], x: ax === 'x' ? fx + sg * 0.03 : x0 + mid, y: 3.65, z: ax === 'z' ? fz + sg * 0.03 : z0 + mid, ry: ax === 'x' ? (sg > 0 ? Math.PI / 2 : -Math.PI / 2) : (sg > 0 ? 0 : Math.PI), w: Math.min(5, a1 - a0) });
          }
        }
        p += seg;
      }
      continue;
    }
    if (s.kind === 'wall' && st === 'parkwall') {
      // low brick wall with coping and piers; the collision above it is an invisible boundary
      const top = Math.min(y1, 2.2);
      b.add('walls', 'brick', worldBox(s.min, [x1, top, z1], 2));
      b.add('walls', 'concrete', worldBox([x0 - 0.08, top, z0 - 0.08], [x1 + 0.08, top + 0.12, z1 + 0.08], 2));
      const [ax] = innerFace(s), len = ax === 'x' ? d : w;
      for (let p = 3; p < len; p += 6) {
        const c = ax === 'x' ? [cx, z0 + p] : [x0 + p, cz];
        b.add('walls', 'brickDark', worldBox([c[0] - (ax === 'x' ? 0.65 : 0.35), y0, c[1] - (ax === 'x' ? 0.35 : 0.65)], [c[0] + (ax === 'x' ? 0.65 : 0.35), top + 0.35, c[1] + (ax === 'x' ? 0.35 : 0.65)], 2));
        b.add('walls', 'concrete', worldBox([c[0] - 0.45, top + 0.35, c[1] - 0.45], [c[0] + 0.45, top + 0.47, c[1] + 0.45], 2));
      }
      continue;
    }
    if (s.kind === 'wall' || s.kind === 'structure') {
      if (st === 'building') {
        b.add('walls', R() < 0.5 ? 'facadePlaster' : 'facadeConcrete', worldBox(s.min, s.max, 6));
        b.add('walls', 'concrete', worldBox([x0 - 0.06, y1 - 0.5, z0 - 0.06], [x1 + 0.06, y1 + 0.02, z1 + 0.06], 2)); // cornice
        b.add('walls', 'roof', worldBox([x0 + 0.2, y1 + 0.02, z0 + 0.2], [x1 - 0.2, y1 + 0.06, z1 - 0.2], 4));
        continue;
      }
      if (st === 'shopfront') {
        b.add('walls', 'plasterTint', worldBox(s.min, s.max, 4), undefined, SHOP_COLORS[Math.floor(Math.abs(cz) / 10) % SHOP_COLORS.length]);
        if (y0 > 2 && h > 2 && d >= 3) { // the lintel over a shop window or door carries the sign
          const sg = cx > 0 ? -1 : 1;
          signs.push({ text: SIGNS[signN++ % SIGNS.length], x: (sg > 0 ? x1 : x0) + sg * 0.03, y: y0 + 0.75, z: cz, ry: sg > 0 ? Math.PI / 2 : -Math.PI / 2, w: Math.min(4.5, d - 0.4) });
        }
        continue;
      }
      const m = st === 'shopwall' ? 'plaster' : st === 'sill' ? 'brickDark' : 'brick';
      b.add('walls', m, worldBox(s.min, s.max, tex(m === 'plaster' ? 'plaster' : 'brick').tile));
      if (st === 'ruin' && y0 < 0.5 && h > 5) {
        // broken top edge: uneven brick courses (visual, on top of the wall)
        const [ax] = innerFace(s), len = ax === 'x' ? d : w;
        for (let p = 0.3; p < len - 0.3; p += 0.6 + R() * 1.2) {
          const bh = R() * 0.9, bw = 0.4 + R() * 0.9;
          if (bh < 0.15) continue;
          b.add('walls', 'brick', ax === 'x' ? worldBox([x0, y1, z0 + p], [x1, y1 + bh, Math.min(z1, z0 + p + bw)], 2) : worldBox([x0 + p, y1, z0], [Math.min(x1, x0 + p + bw), y1 + bh, z1], 2));
        }
        if (R() < 0.55 && (ax === 'x' ? d : w) > 2.5) {
          const [, sg] = innerFace(s);
          graffiti.push(ax === 'x' ? { x: (sg > 0 ? x1 : x0) + sg * 0.02, y: 1.6, z: cz, ry: sg > 0 ? Math.PI / 2 : -Math.PI / 2, s: Math.min(3.2, d - 0.4) } : { x: cx, y: 1.6, z: (sg > 0 ? z1 : z0) + sg * 0.02, ry: sg > 0 ? 0 : Math.PI, s: Math.min(3.2, w - 0.4) });
        }
      }
      if (st === 'shopwall' && R() < 0.3) {
        const [ax, sg] = innerFace(s);
        if ((ax === 'x' ? d : w) > 3) graffiti.push(ax === 'x' ? { x: (sg > 0 ? x1 : x0) + sg * 0.02, y: 1.5, z: cz, ry: sg > 0 ? Math.PI / 2 : -Math.PI / 2, s: 2.6 } : { x: cx, y: 1.5, z: (sg > 0 ? z1 : z0) + sg * 0.02, ry: sg > 0 ? 0 : Math.PI, s: 2.6 });
      }
      continue;
    }
    if (s.kind === 'walkway') {
      if (st === 'playdeck') { b.add('play', 'wood', worldBox(s.min, s.max, 2)); continue; }
      b.add('walls', 'concrete', worldBox(s.min, s.max, 4));
      if (st === 'deck') {
        // highway: lane markings and an expansion joint on top, girders underneath
        for (let x = x0 + 2; x < x1 - 2; x += 6) b.add('decals', 'roadPaint', worldBox([x, y1, -0.07], [x + 3, y1 + 0.01, 0.07]), undefined, 0xe6e0c8);
        for (const z of [z0 + 0.6, z1 - 0.6]) b.add('decals', 'roadPaint', worldBox([x0, y1, z - 0.06], [x1, y1 + 0.01, z + 0.06]), undefined, 0xd8b040);
        for (const z of [z0 + 1.2, cz, z1 - 1.2]) b.add('walls', 'concreteDark', worldBox([x0, y0 - 0.5, z - 0.3], [x1, y0, z + 0.3], 4));
      }
      if (st === 'slab') { // exposed rebar along the open edge
        const k = kit(b, 'walls', cx, y0, cz, 0);
        for (let i = 0; i < 6; i++) k.cyl('rust', -w / 2 + 0.2 + R() * (w - 0.4), -0.05, -d / 2 - 0.15, 0.015, 0.015, 0.5, { seg: 4, rx: Math.PI / 2 + (R() - 0.5) * 0.6 });
      }
      continue;
    }
    if (s.kind === 'rail') {
      if (st === 'guardrail') { b.add('walls', 'concrete', worldBox(s.min, [x1, y1 - 0.2, z1], 2)); b.add('walls', 'metal', worldBox([x0, y1 - 0.2, z0], s.max, 2)); }
      else if (st === 'playrail') b.add('play', 'plastic', worldBox(s.min, s.max, 2), undefined, 0xd8432f);
      else { b.add('walls', 'rust', worldBox(s.min, s.max, 2)); b.add('walls', 'metalDark', worldBox([x0 - 0.02, y1 - 0.06, z0 - 0.02], [x1 + 0.02, y1 + 0.02, z1 + 0.02], 2)); }
      continue;
    }
    // ---- props and pillars: drawn as the object they stand for
    const long = d > w, rot = long ? Math.PI / 2 : 0, Ln = long ? d : w, Wd = long ? w : d;
    const k = kit(b, st || s.kind, cx, y0, cz, rot);
    const tint = () => [0x6b2a24, 0x2f4a66, 0x8a8a84, 0x3c4a3a, 0xb0a890, 0x55565a, 0x7a5c2e, 0x9a2f2a][Math.floor(R() * 8)];
    slot(st || s.kind, { cx, y0, cz, len: Ln, wid: Wd, h, rot, cxs: Math.sign(cx), czs: Math.sign(cz) });
    switch (st) {
      case 'car': case 'carWreck': case 'taxi': case 'van': drawCar(k, Ln, Wd, h, st, st === 'taxi' ? 0xe0b020 : tint(), R); break;
      case 'bus': drawBus(k, Ln, Wd, h); break;
      case 'truck': drawTruck(k, Ln, Wd, h); break;
      case 'jersey': k.box('concrete', 0, 0, 0, Ln, 0.28, Wd); k.box('concrete', 0, 0.28, 0, Ln, 0.2, Wd * 0.72); k.box('concrete', 0, 0.48, 0, Ln, h - 0.48, Wd * 0.45); k.box('plastic', 0, h - 0.2, 0, Ln * 0.98, 0.08, Wd * 0.47, { c: 0xc83a2a }); break;
      case 'firebarrel': drawFire(k, h); fires.push(new THREE.Vector3(cx, y0 + h - 0.15, cz)); break;
      case 'rubble': for (let i = 0; i < 14; i++) { const sz = 0.3 + R() * 1.1; k.box(R() < 0.5 ? 'concrete' : 'brick', (R() - 0.5) * (Ln - sz), 0, (R() - 0.5) * (Wd - sz), sz, Math.min(h, sz * (0.4 + R())), sz * (0.6 + R() * 0.6), { ry: R() * 3, rz: (R() - 0.5) * 0.3 }); } for (let i = 0; i < 5; i++) k.cyl('rust', (R() - 0.5) * Ln, h * 0.6, (R() - 0.5) * Wd, 0.02, 0.02, 1.4, { seg: 4, rz: (R() - 0.5) * 1.6, rx: (R() - 0.5) }); break;
      case 'dumpster': k.box('paint', 0, 0.18, 0, Ln, h - 0.28, Wd, { c: [0x2f5a3a, 0x2f4a66, 0x5a4a2a][Math.floor(R() * 3)] }); k.box('plastic', 0, h - 0.1, -0.05, Ln * 0.98, 0.08, Wd * 1.02, { c: 0x202020, rx: 0.08 }); for (const x of [-1, 1]) for (const z of [-1, 1]) k.cyl('tire', x * (Ln / 2 - 0.2), 0.09, z * (Wd / 2 - 0.15), 0.09, 0.09, 0.08, { rx: Math.PI / 2 }); break;
      case 'crate': k.box('wood', 0, 0, 0, Ln, h, Wd); for (const y of [0.02, h - 0.12]) k.box('wood', 0, y, 0, Ln + 0.04, 0.1, Wd + 0.04); break;
      case 'counter': k.box('plaster', 0, 0, 0, Ln, h - 0.06, Wd); k.box('wood', 0, h - 0.06, 0, Ln + 0.06, 0.06, Wd + 0.1); break;
      case 'planter': k.box('concrete', 0, 0, 0, Ln, h, Wd); k.box('dirt', 0, h - 0.02, 0, Ln - 0.16, 0.03, Wd - 0.16); for (let i = 0; i < 5; i++) k.cyl('bark', 0, h + 0.9, 0, 0.02, 0.05, 1.8, { seg: 5, rz: (R() - 0.5) * 0.9, rx: (R() - 0.5) * 0.9 }); break;
      case 'sandbag': { const n = Math.ceil(Ln / 0.55); for (let row = 0; row < 3; row++) for (let i = 0; i < n; i++) for (const zz of [-Wd / 4, Wd / 4]) k.ball('cloth', -Ln / 2 + 0.28 + i * (Ln - 0.56) / Math.max(1, n - 1) + (row % 2) * 0.12, 0.17 + row * 0.3, zz, 0.3, { sx: 0.95, sy: 0.5, sz: 0.75, c: 0xb8a27a, detail: 0 }); break; }
      case 'container': k.box('paint', 0, 0, 0, Ln, h, Wd, { c: [0x8a2f24, 0x2f5a8a, 0x3a6a4a][Math.floor(R() * 3)] }); for (let x = -Ln / 2 + 0.15; x < Ln / 2; x += 0.3) for (const z of [-1, 1]) k.box('paint', x, 0.1, z * (Wd / 2 + 0.02), 0.08, h - 0.2, 0.04, { c: 0x553a30 }); k.box('rust', 0, h - 0.04, 0, Ln + 0.02, 0.06, Wd + 0.02); break;
      case 'hedge': k.box('leaves', 0, 0, 0, Ln - 0.1, h - 0.15, Wd - 0.1, { c: 0x6a8a50 }); for (let x = -Ln / 2 + 0.4; x < Ln / 2; x += 0.7) k.ball('leaves', x, h - 0.25, 0, Wd * 0.55, { sx: 1.2, sy: 0.6, c: 0x5f7f46 }); break;
      case 'bench': drawBench(k, Ln, Wd, h); break;
      case 'kiosk': drawKiosk(k, Ln, Wd, h, signs, cx, y0, cz, rot); break;
      case 'rider': k.torus('metal', 0, 0.12, 0, 0.12, 0.025, { rx: Math.PI / 2 }); for (let i = 0; i < 4; i++) k.torus('metal', 0, 0.15 + i * 0.07, 0, 0.1, 0.02, { rx: Math.PI / 2 }); k.ball('plastic', 0, 0.62, 0, 0.32, { sx: 1.5, sy: 0.9, sz: 0.8, c: [0xe0b020, 0x3a8ad8, 0xd8432f][Math.floor(R() * 3)] }); k.ball('plastic', Ln * 0.35, 0.85, 0, 0.17, { c: 0xe8e0d0 }); break;
      case 'dome': for (let i = 0; i < 6; i++) k.torus('paint', 0, 0, 0, Ln / 2 - 0.05, 0.035, { arc: Math.PI, ry: (i / 6) * Math.PI, c: i % 2 ? 0xd8432f : 0x3a8ad8 }); for (const y of [0.4, 0.8]) k.torus('paint', 0, y * (Ln / 2), 0, Math.sqrt(1 - y * y) * (Ln / 2 - 0.05), 0.035, { rx: Math.PI / 2, c: 0xe0b020 }); break;
      case 'ballrack': k.box('metal', 0, 0, 0, Ln, 0.06, Wd); k.box('metal', 0, h - 0.4, 0, Ln, 0.04, Wd); for (const x of [-1, 1]) for (const z of [-1, 1]) k.box('metal', x * (Ln / 2 - 0.03), 0, z * (Wd / 2 - 0.03), 0.04, h - 0.4, 0.04); for (let i = 0; i < 6; i++) k.ball('plastic', -Ln / 2 + 0.22 + i * (Ln - 0.44) / 5, h - 0.2, 0, 0.12, { c: 0xd86a22 }); break;
      case 'lowwall': b.add('lowwall', 'brick', worldBox(s.min, [x1, y1 - 0.1, z1], 2)); b.add('lowwall', 'concrete', worldBox([x0 - 0.05, y1 - 0.1, z0 - 0.05], [x1 + 0.05, y1, z1 + 0.05], 2)); break;
      case 'mailbox': k.box('paint', 0, 0, 0, Ln * 0.9, h - 0.25, Wd * 0.9, { c: 0x2f4a8a }); k.cyl('paint', 0, h - 0.25, 0, Wd * 0.45, Wd * 0.45, Ln * 0.9, { rz: Math.PI / 2, c: 0x2f4a8a }); break;
      case 'busstop': drawBusStop(k, Ln, Wd, h, root, cx, y0, cz, rot); break;
      case 'shelf': case 'shelfLow': k.box('metalDark', 0, 0, 0, Ln, 0.08, Wd); for (let y = 0.45; y < h - 0.1; y += 0.5) { k.box('metal', 0, y, 0, Ln, 0.04, Wd); for (let x = -Ln / 2 + 0.2; x < Ln / 2 - 0.1; x += 0.3 + R() * 0.2) k.box('plastic', x, y + 0.04, 0, 0.22, 0.15 + R() * 0.2, Wd * 0.7, { c: tint() }); } for (const x of [-1, 1]) for (const z of [-1, 1]) k.box('metalDark', x * (Ln / 2 - 0.03), 0, z * (Wd / 2 - 0.03), 0.05, h, 0.05); break;
      // pillars
      case 'lamppost': drawLamp(k, h, cx, cz, rot, mats); break;
      case 'tree': drawTree(k, R, style); break;
      case 'post': k.cyl('plastic', 0, h / 2, 0, 0.13, 0.13, h, { c: 0x3a8ad8 }); k.ball('plastic', 0, h + 0.06, 0, 0.16, { c: 0xe0b020 }); break;
      case 'swingpost': drawSwingPost(k, h); break;
      case 'hoop': drawHoop(k, h, cz, rot, mats); break;
      case 'support': k.box('concrete', 0, 0, 0, Ln, h, Wd); k.box('concrete', 0, h - 0.45, 0, Ln + 0.3, 0.45, Wd + 0.5); k.box('roadPaint', 0, 0.3, 0, Ln + 0.01, 0.25, Wd + 0.01, { c: 0xd8b040 }); break;
      default: k.box('concrete', 0, 0, 0, Ln, h, Wd);
    }
  }

  // ---------------------------------------------------------------- flames in the fire barrels (two crossed flickering cards each)
  if (fires.length) {
    const fm = new THREE.MeshBasicMaterial({ map: fireTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    for (const [i, f] of fires.entries()) {
      const g = new THREE.Group();
      for (const ry of [0, Math.PI / 2]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 1.0), fm); m.position.y = 0.45; m.rotation.y = ry; g.add(m); }
      g.position.copy(f); root.add(g);
      animated.push((t) => { g.scale.set(1 + Math.sin(t * 9 + i) * 0.08, 0.85 + Math.sin(t * 7.3 + i * 2) * 0.15 + Math.sin(t * 13 + i) * 0.05, 1); g.rotation.y = t * 0.6 + i; });
    }
  }

  // ---------------------------------------------------------------- ramps
  for (const r of map.ramps) drawRamp(b, r, R);

  // ---------------------------------------------------------------- swings: crossbars and moving seats between paired posts
  const posts = map.solids.filter((s) => s.style === 'swingpost').map((s) => [(s.min[0] + s.max[0]) / 2, (s.min[2] + s.max[2]) / 2, s.max[1], s.min[1]]);
  for (const [x, z, top, y0] of posts) {
    const other = posts.find(([x2, z2]) => z2 === z && x2 > x && x2 - x < 7);
    if (!other) continue;
    const span = other[0] - x;
    const k = kit(b, 'play', x + span / 2, y0, z, 0);
    k.cyl('metal', 0, top - y0 + 0.05, 0, 0.07, 0.07, span + 0.3, { rz: Math.PI / 2 });
    for (const sx of [-0.3, 0.3]) {
      const g = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.22), mats.tire);
      seat.position.y = -(top - y0) + 0.55;
      g.add(seat);
      for (const dx of [-0.22, 0.22]) { const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, top - y0 - 0.55, 4), mats.metal); ch.position.set(dx, -(top - y0 - 0.55) / 2, 0); g.add(ch); }
      g.position.set(x + span / 2 + sx * span, top + 0.05, z);
      root.add(g);
      const ph = R() * 6;
      animated.push((t) => { g.rotation.x = Math.sin(t * 1.3 + ph) * 0.12; });
    }
  }

  // ---------------------------------------------------------------- road markings, puddles, litter
  const B = map.bounds;
  const paint = (x0: number, z0: number, x1: number, z1: number, c: number, y = 0.012) => b.add('decals', 'roadPaint', worldBox([x0, y - 0.01, z0], [x1, y, z1]), undefined, c);
  const solidAt = (x: number, z: number) => map.solids.some((s) => s.kind !== 'floor' && s.min[1] < 0.5 && x > s.min[0] - 0.2 && x < s.max[0] + 0.2 && z > s.min[2] - 0.2 && z < s.max[2] + 0.2);
  const floorTop = (x: number, z: number) => Math.max(-9, ...map.solids.filter((s) => s.kind === 'floor' && x >= s.min[0] && x <= s.max[0] && z >= s.min[2] && z <= s.max[2]).map((s) => s.max[1]));
  if (style === 'city' || style === 'street') {
    const W = style === 'city' ? 8 : 7;
    for (let z = B.minZ + 1; z < B.maxZ - 2; z += 4.5) if (floorTop(0, z) < 0.05 && Math.abs(z) > 14) paint(-0.08, z, 0.08, z + 2.4, style === 'street' ? 0xb89a40 : 0x9e9a8e);
    if (style === 'street') for (const x of [-0.25, 0.25]) for (let z = B.minZ + 1; z < B.maxZ - 1; z += 3) if (Math.abs(z) > 5) paint(x - 0.06, z, x + 0.06, z + 2.6, 0xb89a40);
    for (const zc of style === 'city' ? [-13.5, 13.5, -33, 33] : [-33, 33]) for (let x = -W + 0.5; x < W - 0.5; x += 1.1) paint(x, zc - 1.6, x + 0.6, zc + 1.6, 0xb4b0a4); // crossings
    if (style === 'city') {
      for (let x = 13; x < B.maxX - 3; x += 4.5) for (const sx of [-1, 1]) paint(sx * x - 1.2, -0.08, sx * x + 1.2, 0.08, 0x9e9a8e);
      for (const xc of [-10, 10]) for (let z = -5.5; z < 5.5; z += 1.1) paint(xc - 1.6, z, xc + 1.6, z + 0.6, 0xb4b0a4);
    }
    // puddles and litter on the road
    const PUD = new THREE.CircleGeometry(1, 20);
    for (let i = 0; i < (quality === 'low' ? 10 : 22); i++) {
      const x = (R() - 0.5) * (B.maxX - B.minX - 4), z = (R() - 0.5) * (B.maxZ - B.minZ - 4), y = floorTop(x, z);
      if (y < -1 || y > 0.2 || solidAt(x, z)) continue;
      b.add('decals', 'puddle', PUD.clone(), mat(x, y + 0.008, z, R() * 3, -Math.PI / 2, 0, 0.6 + R() * 1.4, 0.4 + R() * 0.9, 1));
    }
    for (let i = 0; i < (quality === 'low' ? 40 : 110); i++) {
      const x = (R() - 0.5) * (B.maxX - B.minX - 2), z = (R() - 0.5) * (B.maxZ - B.minZ - 2), y = floorTop(x, z);
      if (y < -1 || solidAt(x, z)) continue;
      const k = kit(b, 'decals', x, y, z, R() * 6);
      if (R() < 0.6) k.box('plastic', 0, 0, 0, 0.18 + R() * 0.2, 0.004, 0.14 + R() * 0.2, { c: R() < 0.5 ? 0xd8d4c8 : 0x8a8478 });
      else if (R() < 0.5) k.cyl('plastic', 0, 0.035, 0, 0.033, 0.033, 0.12, { rz: Math.PI / 2, c: tintCan(R) });
      else k.box(R() < 0.5 ? 'concrete' : 'brick', 0, 0, 0, 0.12 + R() * 0.25, 0.05 + R() * 0.08, 0.1 + R() * 0.2, { ry: R() * 3 });
    }
  }
  if (style === 'park') {
    // parking bays in the lots
    for (const sz of [-1, 1]) for (let x = -27; x <= 27; x += 3) if (Math.abs(x) > 4) paint(x - 0.06, sz * 31.5 - 2.3, x + 0.06, sz * 31.5 + 2.3, 0xe6e0c8, 0.05);
    // flower beds and bushes against the park wall (inside the wall's footprint margin)
    for (let i = 0; i < (quality === 'low' ? 30 : 70); i++) {
      const side = Math.floor(R() * 4), t = R();
      const x = side < 2 ? B.minX + 0.5 + t * (B.maxX - B.minX - 1) : side === 2 ? B.minX + 0.45 : B.maxX - 0.45;
      const z = side >= 2 ? -28 + t * 56 : side === 0 ? B.minZ + 0.45 : B.maxZ - 0.45;
      if (Math.abs(z) > 28 && side >= 2) continue;
      b.add('park', 'leaves', new THREE.IcosahedronGeometry(0.55 + R() * 0.3, 1), mat(x, 0.3, z, 0, 0, 0, 1, 0.75, 1), [0x5f7f46, 0x6f8f4a, 0x86884a, 0x9a4a6a, 0xd8c040][Math.floor(R() * 5)]);
    }
  }

  // ---------------------------------------------------------------- graffiti and shop signs
  const gTex = [0, 1, 2, 3].map((i) => new THREE.MeshStandardMaterial({ map: graffitiTexture(map.id.length * 13 + i * 7, aniso), transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }));
  for (const [i, gr] of graffiti.entries()) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(gr.s, gr.s / 2), gTex[i % gTex.length]);
    m.position.set(gr.x, gr.y, gr.z); m.rotation.y = gr.ry; root.add(m);
  }
  const SIGN_COL = [['#1d3557', '#f1faee'], ['#7a1f1f', '#ffd166'], ['#2a4d3a', '#f4f1de'], ['#3a2a4d', '#ffb4a2'], ['#111111', '#e9c46a']];
  for (const [i, sg] of signs.entries()) {
    const [bg, fg] = SIGN_COL[i % SIGN_COL.length];
    const lit = L.lampsOn && i % 2 === 0;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sg.w, sg.w / 4), lit ? new THREE.MeshBasicMaterial({ map: signTexture(sg.text, bg, fg, aniso), color: 0xd8d0c0 }) : new THREE.MeshStandardMaterial({ map: signTexture(sg.text, bg, fg, aniso), roughness: 0.7 }));
    m.position.set(sg.x, sg.y, sg.z); m.rotation.y = sg.ry; root.add(m);
  }

  // ---------------------------------------------------------------- the world beyond: skyline / houses
  const outside = (x: number, z: number, pad: number) => x < B.minX - pad || x > B.maxX + pad || z < B.minZ - pad || z > B.maxZ + pad;
  if (style === 'park') {
    for (let i = 0; i < 46; i++) { // houses along the streets around the park
      const a = R() * Math.PI * 2, rr = 52 + R() * 30;
      const x = Math.cos(a) * rr * 1.1, z = Math.sin(a) * rr * 1.25;
      if (!outside(x, z, 8)) continue;
      const k = kit(b, 'world', x, 0, z, Math.round(a / (Math.PI / 2)) * (Math.PI / 2));
      const w = 7 + R() * 5, d = 7 + R() * 4, h = 5 + R() * 4;
      k.box('plasterTint', 0, 0, 0, w, h, d, { c: [0xe8dcc8, 0xc8d0d8, 0xd8c0a8, 0xb8c8b0][Math.floor(R() * 4)] });
      // gable roof: a triangular prism along the house's width
      const sh = new THREE.Shape([new THREE.Vector2(-d / 2 - 0.3, 0), new THREE.Vector2(d / 2 + 0.3, 0), new THREE.Vector2(0, d * 0.42)]);
      const roofG = new THREE.ExtrudeGeometry(sh, { depth: w + 0.4, bevelEnabled: false });
      roofG.translate(0, 0, -(w + 0.4) / 2);
      k.geo('roof', roofG, 0, h, 0, { ry: Math.PI / 2 });
    }
    for (let i = 0; i < 60; i++) { // street trees
      const a = R() * Math.PI * 2, rr = 40 + R() * 40;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr * 1.2;
      if (!outside(x, z, 3)) continue;
      const k = kit(b, 'world', x, 0, z, 0);
      k.cyl('bark', 0, 2, 0, 0.25, 0.32, 4, { seg: 6 });
      k.ball('leaves', 0, 5.2, 0, 2.6 + R(), { c: [0x5f7f46, 0x6f8f4a, 0x4f6f3a][Math.floor(R() * 3)], sy: 0.85 });
    }
  }
  const towers = style === 'park' ? 22 : 70;
  for (let i = 0; i < towers; i++) {
    const a = R() * Math.PI * 2, rr = (style === 'park' ? 110 : 62) + R() * 80;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    if (!outside(x, z, 10)) continue;
    const w = 12 + R() * 16, d = 12 + R() * 16, h = (style === 'park' ? 25 : 22) + R() * (style === 'city' ? 55 : 40);
    const fm = FACADES[Math.floor(R() * 3)];
    b.add('world', fm, worldBox([x - w / 2, -0.05, z - d / 2], [x + w / 2, h, z + d / 2], 6));
    b.add('world', 'roof', worldBox([x - w / 2 - 0.2, h, z - d / 2 - 0.2], [x + w / 2 + 0.2, h + 0.6, z + d / 2 + 0.2], 4));
    if (style === 'city' && R() < 0.4) b.add('world', 'concreteDark', worldBox([x - w / 2, h * (0.5 + R() * 0.4), z - d / 2], [x - w / 2 + w * R() * 0.6, h + 0.6, z + d / 2], 4)); // gutted floors
  }

  // ---------------------------------------------------------------- sky dome and sun
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTexture(L, th.fog, map.id.length * 31), side: THREE.BackSide, fog: false, depthWrite: false });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 48, 24), skyMat);
  sky.renderOrder = -2; sky.frustumCulled = false;
  const sunDir = new THREE.Vector3(...L.sunDir).normalize();
  const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: L.sun, fog: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending }));
  sun.scale.setScalar(40 - L.clouds * 18); sun.position.copy(sunDir).multiplyScalar(185); sun.renderOrder = -1;
  const skyRig = new THREE.Group(); skyRig.add(sky, sun);
  sky.onBeforeRender = (_r, _s, cam) => { skyRig.position.copy(cam.position); };
  root.add(skyRig);

  // ---------------------------------------------------------------- merge batches into meshes (one group per prop kind)
  const groups = new Map<string, THREE.Group>();
  for (const [gname, gm] of b.groups) {
    const g = new THREE.Group(); g.name = `outdoor_${gname}`;
    for (const [mname, list] of gm) {
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mats[mname]);
      mesh.receiveShadow = gname !== 'world';
      mesh.castShadow = quality === 'high' && gname !== 'ground' && gname !== 'decals' && gname !== 'world';
      g.add(mesh);
    }
    groups.set(gname, g);
    root.add(g);
  }

  // optional authored models replace the procedural stand-ins kind by kind
  void applyModelSlots(slots, groups, root, quality === 'high');

  return {
    root,
    update(t: number) { for (const f of animated) f(t); },
  };
}

const tintCan = (R: () => number) => [0xc83a2a, 0x3a8ad8, 0xe0b020, 0x2f8a4a][Math.floor(R() * 4)];

// ------------------------------------------------------------------ prop drawings (local frame: X = length)
function drawCar(k: Kit, L: number, W: number, H: number, kind: string, color: number, R: () => number) {
  const s = H / 1.5, wreck = kind === 'carWreck', body = wreck ? 'rust' : 'paint';
  const wr = 0.32 * Math.min(1.2, s);
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    if (wreck && x > 0 && z > 0) continue; // a wheel is missing
    k.cyl('tire', x * L * 0.32, wr, z * (W / 2 - 0.13), wr, wr, 0.24, { rx: Math.PI / 2, seg: 12 });
    k.cyl('metal', x * L * 0.32, wr, z * (W / 2 - 0.005), wr * 0.55, wr * 0.55, 0.02, { rx: Math.PI / 2, seg: 10 });
  }
  if (kind === 'van') {
    k.box(body, 0, 0.28 * s, 0, L, H - 0.3 * s, W * 0.98, { c: color });
    k.box('glass', L * 0.44, H * 0.5, 0, L * 0.1, H * 0.32, W * 0.9, { rz: 0.35 });
    k.box('glass', L * 0.28, H * 0.55, 0, L * 0.22, H * 0.22, W * 0.99);
  } else {
    k.box(body, 0, 0.26 * s, 0, L, 0.56 * s, W * 0.98, { c: color, rz: wreck ? 0.03 : 0 });
    k.box(body, L * 0.36, 0.82 * s - 0.08, 0, L * 0.28, 0.08, W * 0.94, { c: color, rz: -0.08 });   // bonnet slope
    k.box(wreck ? 'dark' : 'glass', -L * 0.04, 0.8 * s, 0, L * 0.5, 0.48 * s, W * 0.86);              // glasshouse
    k.box(body, -L * 0.05, 1.27 * s - (wreck ? 0.12 : 0), 0, L * 0.46, 0.08 * s, W * 0.88, { c: color, rz: wreck ? 0.12 : 0 }); // roof
    for (const z of [-1, 1]) k.box(body, L * 0.2, 0.8 * s, z * W * 0.43, 0.06, 0.48 * s, 0.05, { c: color, rz: -0.5 }); // A-pillars
  }
  k.box(body === 'rust' ? 'rust' : 'metalDark', 0, 0.16 * s, 0, L * 1.01, 0.12 * s, W * 0.99);         // sills / bumpers
  if (!wreck) { for (const z of [-1, 1]) { k.box('lightW', L / 2, 0.62 * s, z * W * 0.33, 0.04, 0.1, 0.3); k.box('lightR', -L / 2, 0.66 * s, z * W * 0.35, 0.04, 0.1, 0.24); } }
  if (kind === 'taxi') k.box('plastic', -L * 0.05, 1.35 * s, 0, 0.5, 0.18, 0.25, { c: 0xf2e8c8 });
  if (wreck && R() < 0.8) k.box('dark', L * 0.1, 0.5 * s, W * 0.495, L * 0.3, 0.3, 0.02); // scorched panel
}

function drawBus(k: Kit, L: number, W: number, H: number) {
  for (const x of [-0.34, 0.3]) for (const z of [-1, 1]) k.cyl('tire', x * L, 0.48, z * (W / 2 - 0.2), 0.48, 0.48, 0.32, { rx: Math.PI / 2, seg: 14 });
  k.box('paint', 0, 0.3, 0, L, 1.1, W, { c: 0xc8a050 });                    // lower body, faded livery
  k.box('glass', 0, 1.4, 0, L - 0.5, 1.0, W + 0.02);                        // window band
  k.box('paint', 0, 1.4, 0, L, 1.0, W - 0.04, { c: 0xd8d0b8 });             // pillars behind the glass read as frames
  for (let x = -L / 2 + 0.9; x < L / 2 - 0.5; x += 1.5) k.box('paint', x, 1.4, 0, 0.12, 1.0, W + 0.04, { c: 0xd8d0b8 });
  k.box('rust', 0, 2.4, 0, L, H - 2.45, W);                                 // fire-blackened roof
  k.box('metalDark', 0, 0.22, 0, L + 0.06, 0.25, W + 0.04);
  k.box('dark', L / 2 - 0.02, 1.2, 0, 0.06, 1.3, W * 0.9);                  // smashed windscreen
  k.box('plastic', L / 2 + 0.02, 2.5, 0, 0.04, 0.3, W * 0.7, { c: 0x202020 }); // destination blind
}

function drawTruck(k: Kit, L: number, W: number, H: number) {
  for (const x of [-0.35, -0.15, 0.32]) for (const z of [-1, 1]) k.cyl('tire', x * L, 0.45, z * (W / 2 - 0.2), 0.45, 0.45, 0.3, { rx: Math.PI / 2, seg: 12 });
  k.box('corrugated', -L * 0.14, 0.55, 0, L * 0.72, H - 0.55, W);
  k.box('paint', L * 0.36, 0.45, 0, L * 0.28, H * 0.75, W * 0.96, { c: 0x2f4a66 });
  k.box('glass', L * 0.5 - 0.02, H * 0.55, 0, 0.04, H * 0.3, W * 0.85);
  k.box('metalDark', 0, 0.3, 0, L, 0.25, W * 0.8);
}

function drawFire(k: Kit, h: number) {
  k.cyl('rust', 0, (h - 0.05) / 2, 0, 0.32, 0.32, h - 0.05, { seg: 14, open: true });
  for (const y of [0.2, h - 0.25]) k.torus('rust', 0, y, 0, 0.33, 0.02, { rx: Math.PI / 2 });
  k.cyl('dark', 0, h - 0.15, 0, 0.3, 0.3, 0.02, { seg: 14 });
}

function drawBench(k: Kit, L: number, W: number, h: number) {
  for (let i = 0; i < 3; i++) k.box('wood', 0, h * 0.5, -W / 2 + 0.12 + i * 0.13, L, 0.04, 0.1);
  for (let i = 0; i < 2; i++) k.box('wood', 0, h * 0.62 + i * 0.16, W / 2 - 0.08, L, 0.1, 0.04, { rx: -0.2 });
  for (const x of [-1, 1]) { k.box('metalDark', x * (L / 2 - 0.15), 0, 0, 0.06, h * 0.5, W * 0.8); k.box('metalDark', x * (L / 2 - 0.15), h * 0.5, W / 2 - 0.08, 0.06, h * 0.5, 0.05); }
}

function drawKiosk(k: Kit, L: number, W: number, h: number, signs: { text: string; x: number; y: number; z: number; ry: number; w: number }[], cx: number, y0: number, cz: number, rot: number) {
  k.box('brick', 0, 0, 0, L, h - 0.3, W);
  k.box('concrete', 0, h - 0.3, 0, L + 0.6, 0.3, W + 0.6);
  for (const z of [-1, 1]) { k.box('shutter', -L * 0.2, 0.05, z * (W / 2 + 0.01), L * 0.35, 2.1, 0.02); k.box('plastic', L * 0.22, 0.05, z * (W / 2 + 0.01), 0.9, 2.0, 0.02, { c: 0x3a6a4a }); }
  // sign on the long faces (rot is 0 or pi/2; signs are drawn in world space)
  const off = W / 2 + 0.03;
  for (const z of [-1, 1]) {
    const lx = 0, lz = z * off, c = Math.cos(rot), s = Math.sin(rot);
    signs.push({ text: z < 0 ? 'PARK CAFE' : 'TOILETS', x: cx + lx * c + lz * s, y: y0 + h - 0.75, z: cz - lx * s + lz * c, ry: rot + (z > 0 ? 0 : Math.PI), w: Math.min(3.4, L - 0.6) });
  }
}

function drawBusStop(k: Kit, L: number, W: number, h: number, root: THREE.Group, cx: number, y0: number, cz: number, rot: number) {
  for (const x of [-1, 1]) k.box('metal', x * (L / 2 - 0.04), 0, 0, 0.06, h, 0.06);
  k.box('metal', 0, h - 0.06, 0.4, L + 0.2, 0.06, 1.1);
  k.box('metalDark', 0, 0.45, 0.35, L - 0.2, 0.05, 0.3);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(L - 0.1, h - 0.4, 0.03), new THREE.MeshStandardMaterial({ color: 0x9fb4c0, transparent: true, opacity: 0.3, roughness: 0.05, metalness: 0.3, depthWrite: false }));
  const poster = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 1.25), new THREE.MeshBasicMaterial({ map: posterTexture(Math.round(cx * 7 + cz)), color: 0xcfcfcf }));
  const g = new THREE.Group();
  glass.position.set(0, 0.3 + (h - 0.4) / 2, 0); poster.position.set(L / 2 - 0.45, 1.3, 0.02);
  g.add(glass, poster); g.position.set(cx, y0, cz); g.rotation.y = rot;
  root.add(g);
}

function drawLamp(k: Kit, h: number, cx: number, cz: number, rot: number, mats: Record<string, THREE.Material>) {
  void mats;
  k.cyl('metalDark', 0, h / 2, 0, 0.07, 0.11, h, { seg: 8 });
  k.cyl('metalDark', 0, 0.3, 0, 0.16, 0.18, 0.6, { seg: 8 });
  // arm reaches toward the road (toward x = 0); the kit is rotated by `rot`
  const toward = -Math.sign(cx || 1);
  const ax = toward * Math.cos(rot), az = toward * Math.sin(rot);
  void cz;
  k.box('metalDark', ax * 0.8, h - 0.12, az * 0.8, Math.abs(ax) > 0.5 ? 1.6 : 0.08, 0.08, Math.abs(ax) > 0.5 ? 0.08 : 1.6);
  k.box('metalDark', ax * 1.55, h - 0.28, az * 1.55, 0.55, 0.16, 0.3, { ry: Math.abs(ax) > 0.5 ? 0 : Math.PI / 2 });
  k.box('lamp', ax * 1.55, h - 0.31, az * 1.55, 0.45, 0.03, 0.22, { ry: Math.abs(ax) > 0.5 ? 0 : Math.PI / 2 });
}

function drawTree(k: Kit, R: () => number, style: string) {
  const dead = style === 'city';
  k.cyl('bark', 0, 1.9, 0, 0.2, 0.3, 3.8, { seg: 7 });
  for (let i = 0; i < 4; i++) { const a = R() * Math.PI * 2; k.cyl('bark', Math.cos(a) * 0.5, 3.6, Math.sin(a) * 0.5, 0.05, 0.12, 1.8, { seg: 5, rz: Math.cos(a) * 0.6, rx: -Math.sin(a) * 0.6 }); }
  if (dead) return;
  const n = 4 + Math.floor(R() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + R(), rr = i === 0 ? 0 : 0.9 + R() * 0.7;
    k.ball('leaves', Math.cos(a) * rr, 4.4 + R() * 1.2, Math.sin(a) * rr, 1.2 + R() * 0.7, { c: [0x5f7f46, 0x6f8f4a, 0x56743e, 0x7a8a48][Math.floor(R() * 4)], sy: 0.8 });
  }
}

function drawSwingPost(k: Kit, h: number) {
  for (const z of [-1, 1]) k.cyl('metal', 0, h / 2, z * 0.45, 0.06, 0.06, h + 0.1, { rx: z * 0.33 });
  k.box('metal', 0, 0.9, 0, 0.05, 0.05, 1.0);
}

function drawHoop(k: Kit, h: number, cz: number, rot: number, mats: Record<string, THREE.Material>) {
  void mats; void rot;
  const dir = -Math.sign(cz || 1); // face the court centre
  k.cyl('metal', 0, h / 2, 0, 0.1, 0.12, h, { seg: 8 });
  k.box('metal', 0, h - 0.3, dir * 0.5, 0.08, 0.08, 1.0);
  k.box('paint', 0, h - 0.65, dir * 1.0, 1.8, 1.05, 0.05, { c: 0xe8e8e0 });
  k.box('paint', 0, h - 0.5, dir * 1.03, 0.6, 0.45, 0.01, { c: 0xc83a2a });
  k.torus('plastic', 0, h - 0.6, dir * 1.3, 0.23, 0.018, { rx: Math.PI / 2, c: 0xd86a22 });
  k.cyl('net', 0, h - 0.8, dir * 1.3, 0.23, 0.16, 0.4, { open: true, seg: 12 });
}

function drawRamp(b: Batches, r: RampDef, R: () => number) {
  const st = r.style ?? '';
  const lenA = r.axis === 'x' ? r.maxX - r.minX : r.maxZ - r.minZ;
  if (st === 'stairs') {
    const n = Math.max(2, Math.round(lenA / 0.32)), lo = Math.min(r.y0, r.y1), hi = Math.max(r.y0, r.y1), up = r.y1 > r.y0;
    for (let i = 0; i < n; i++) {
      const a0 = i / n, a1 = (i + 1) / n;
      const yTop = lo + (hi - lo) * (up ? a1 : 1 - a0);
      const [x0, x1, z0, z1] = r.axis === 'x' ? [r.minX + a0 * lenA, r.minX + a1 * lenA, r.minZ, r.maxZ] : [r.minX, r.maxX, r.minZ + a0 * lenA, r.minZ + a1 * lenA];
      b.add('ramps', 'concrete', worldBox([x0, lo, z0], [x1, yTop, z1], 2));
      b.add('ramps', 'roadPaint', worldBox(r.axis === 'x' ? [up ? x1 - 0.05 : x0, yTop - 0.004, z0 + 0.02] : [x0 + 0.02, yTop - 0.004, up ? z1 - 0.05 : z0], r.axis === 'x' ? [up ? x1 : x0 + 0.05, yTop + 0.002, z1 - 0.02] : [x1 - 0.02, yTop + 0.002, up ? z1 : z0 + 0.05]), undefined, 0xd8b040);
    }
    return;
  }
  const g = wedge(r.minX, r.maxX, r.minZ, r.maxZ, r.axis, r.y0, r.y1, st === 'bowl' ? 4 : 2);
  if (st === 'slide') {
    b.add('play', 'paint', g, undefined, 0xd8432f);
    // side walls follow the slope
    const len = r.axis === 'x' ? r.maxX - r.minX : r.maxZ - r.minZ, rise = r.y1 - r.y0, ang = Math.atan2(rise, len);
    const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2, cy = (r.y0 + r.y1) / 2 + 0.18;
    for (const side of [-1, 1]) {
      const off = side * ((r.axis === 'x' ? r.maxZ - r.minZ : r.maxX - r.minX) / 2);
      const m = r.axis === 'x' ? mat(cx, cy, cz + off, 0, 0, ang) : mat(cx + off, cy, cz, 0, -ang, 0);
      b.add('play', 'paint', new THREE.BoxGeometry(r.axis === 'x' ? Math.hypot(len, rise) : 0.05, 0.3, r.axis === 'x' ? 0.05 : Math.hypot(len, rise)), m, 0xe0b020);
    }
    return;
  }
  if (st === 'climb') {
    b.add('play', 'wood', g);
    const n = Math.round(lenA / 0.45), lo = Math.min(r.y0, r.y1), hi = Math.max(r.y0, r.y1), up = r.y1 > r.y0;
    for (let i = 1; i < n; i++) {
      const a = i / n, y = lo + (hi - lo) * (up ? a : 1 - a) + 0.02;
      const m = r.axis === 'z' ? mat((r.minX + r.maxX) / 2, y, r.minZ + a * lenA, 0, 0, Math.PI / 2) : mat(r.minX + a * lenA, y, (r.minZ + r.maxZ) / 2, 0, Math.PI / 2, 0);
      b.add('play', 'plastic', new THREE.CylinderGeometry(0.035, 0.035, (r.axis === 'z' ? r.maxX - r.minX : r.maxZ - r.minZ) - 0.1, 6), m, 0x3a8ad8);
    }
    return;
  }
  void R;
  b.add('ramps', 'concrete', g);
}
