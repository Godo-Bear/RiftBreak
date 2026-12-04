import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapDef, MapTheme, SolidDef } from '../../shared/map/types';
import { worldBox } from './geometry';
import { glowTexture, hazardTexture } from './textures';

/**
 * Set dressing: visual-only detail layered on top of a map's collision boxes (wall trim, pipes, decals,
 * hanging machinery, particles) plus themed set pieces for each map style. Nothing here affects collision:
 * anything inside the play space hugs a surface (at most a few cm proud of it) or sits above head height.
 * Everything static is merged into one mesh per material to keep draw calls low; no lights are added.
 */
export interface Dressing {
  root: THREE.Group;
  update(t: number): void;
  /** Solids this layer renders itself (the base builder skips them). */
  handles(s: SolidDef): boolean;
  /** True when liquids replace the plain hazard discs. */
  liquids: boolean;
}

type Geo = THREE.BufferGeometry;
const BLUE = 0x2fa8ff, ORANGE = 0xff7a1a;

/** Deterministic random numbers so dressing looks the same on every client. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, n: number) => void, srgb = true) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Team insignia painted on the floor of each base. */
function insigniaTexture(team: number) {
  const col = team === 0 ? '#2fa8ff' : '#ff7a1a';
  return canvasTex(256, (g, n) => {
    g.clearRect(0, 0, n, n);
    g.strokeStyle = col; g.fillStyle = col; g.globalAlpha = 0.85;
    g.lineWidth = 10; g.beginPath(); g.arc(128, 128, 112, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 3; g.beginPath(); g.arc(128, 128, 96, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 3; i++) { // chevrons pointing toward the centre of the map
      const y = 70 + i * 34;
      g.beginPath(); g.moveTo(68, y + 30); g.lineTo(128, y); g.lineTo(188, y + 30); g.lineTo(188, y + 46); g.lineTo(128, y + 16); g.lineTo(68, y + 46); g.closePath(); g.fill();
    }
    g.font = 'bold 22px sans-serif'; g.textAlign = 'center'; g.globalAlpha = 0.9;
    g.fillText(team === 0 ? 'VANGUARD' : 'SPECTRE', 128, 212);
    // scuffs so it reads as paint on metal
    const r = rng(team + 7); g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 260; i++) { g.globalAlpha = r() * 0.6; g.fillRect(r() * n, r() * n, 1 + r() * 5, 1 + r() * 2); }
  });
}

/** Molten metal: dark crust plates over bright cracks (scrolled in update). */
function lavaTexture() {
  return canvasTex(256, (g, n) => {
    const r = rng(11);
    g.fillStyle = '#ff7b1c'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 90; i++) {
      const x = r() * n, y = r() * n, w = 18 + r() * 46, h = 12 + r() * 30;
      g.fillStyle = `rgba(${40 + r() * 50},${10 + r() * 14},6,${0.75 + r() * 0.25})`;
      g.beginPath();
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2, rr = 0.7 + r() * 0.3;
        const px = x + Math.cos(a) * w * 0.5 * rr, py = y + Math.sin(a) * h * 0.5 * rr;
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath(); g.fill();
    }
    const gr = g.createRadialGradient(n / 2, n / 2, 10, n / 2, n / 2, n * 0.7);
    gr.addColorStop(0, 'rgba(255,220,120,0.25)'); gr.addColorStop(1, 'rgba(255,220,120,0)');
    g.fillStyle = gr; g.fillRect(0, 0, n, n);
  });
}

/** Coolant: pale caustic ripples. */
function coolantTexture() {
  return canvasTex(256, (g, n) => {
    const r = rng(3);
    g.fillStyle = '#1f9fd0'; g.fillRect(0, 0, n, n);
    g.strokeStyle = 'rgba(210,250,255,0.55)';
    for (let i = 0; i < 70; i++) {
      g.lineWidth = 1 + r() * 2.5;
      g.beginPath(); const x = r() * n, y = r() * n;
      g.ellipse(x, y, 8 + r() * 26, 5 + r() * 16, r() * Math.PI, 0, Math.PI * (1 + r()));
      g.stroke();
    }
  });
}

/** Faint nebula sky for open-space maps. */
function nebulaTexture() {
  return canvasTex(512, (g, n) => {
    g.fillStyle = '#010208'; g.fillRect(0, 0, n, n);
    const r = rng(21);
    for (const [cx, cy, rad, col] of [[0.25, 0.45, 0.35, '90,50,170'], [0.7, 0.4, 0.3, '30,70,160'], [0.55, 0.6, 0.25, '150,60,140'], [0.9, 0.5, 0.2, '60,40,140']] as [number, number, number, string][]) {
      for (let i = 0; i < 26; i++) {
        const x = (cx + (r() - 0.5) * rad) * n, y = (cy + (r() - 0.5) * rad * 0.6) * n, s = (0.04 + r() * 0.12) * n;
        const gr = g.createRadialGradient(x, y, 0, x, y, s);
        gr.addColorStop(0, `rgba(${col},${0.10 + r() * 0.12})`); gr.addColorStop(1, `rgba(${col},0)`);
        g.fillStyle = gr; g.fillRect(x - s, y - s, s * 2, s * 2);
      }
    }
  });
}

/** Wall console: scrolling readout lines in the map's accent colour. */
function consoleTexture(color: number) {
  const c = '#' + new THREE.Color(color).getHexString();
  return canvasTex(128, (g, n) => {
    const r = rng(color & 0xffff);
    g.fillStyle = '#04080d'; g.fillRect(0, 0, n, n);
    g.fillStyle = c;
    for (let y = 10; y < n - 8; y += 9) { g.globalAlpha = 0.35 + r() * 0.6; g.fillRect(8, y, 12 + r() * 90, 4); }
    g.globalAlpha = 0.9; g.strokeStyle = c; g.lineWidth = 2; g.strokeRect(3, 3, n - 6, n - 6);
  });
}

/** Furnace fire: white-hot core fading to deep orange at the edges. */
function fireTexture() {
  return canvasTex(128, (g, n) => {
    const gr = g.createRadialGradient(n / 2, n * 0.75, 4, n / 2, n * 0.6, n * 0.75);
    gr.addColorStop(0, '#fff3c4'); gr.addColorStop(0.3, '#ffb347'); gr.addColorStop(0.7, '#e2551a'); gr.addColorStop(1, '#4a1204');
    g.fillStyle = gr; g.fillRect(0, 0, n, n);
    const r = rng(9);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,${200 + r() * 55},${120 + r() * 80},${r() * 0.4})`; g.fillRect(r() * n, n * 0.3 + r() * n * 0.7, 2 + r() * 6, 8 + r() * 24); }
  });
}

/** Gas-giant style planet bands with a soft terminator. */
function planetTexture() {
  return canvasTex(512, (g, n) => {
    const r = rng(17);
    const cols = ['#2d4f8f', '#3b67a8', '#5a86c4', '#25427a', '#6d97d0', '#33588f', '#7aa3d8'];
    let y = 0;
    while (y < n) { const h = 6 + r() * 30; g.fillStyle = cols[Math.floor(r() * cols.length)]; g.fillRect(0, y, n, h + 1); y += h; }
    for (let i = 0; i < 120; i++) { g.fillStyle = `rgba(230,240,255,${r() * 0.18})`; g.beginPath(); g.ellipse(r() * n, r() * n, 10 + r() * 60, 2 + r() * 6, 0, 0, Math.PI * 2); g.fill(); }
  }, true);
}

/** Solar panel cells. */
function solarTexture() {
  return canvasTex(128, (g, n) => {
    g.fillStyle = '#0b1635'; g.fillRect(0, 0, n, n);
    g.strokeStyle = '#6c7fa8'; g.lineWidth = 2;
    for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * 16, 0); g.lineTo(i * 16, n); g.stroke(); g.beginPath(); g.moveTo(0, i * 16); g.lineTo(n, i * 16); g.stroke(); }
    const gr = g.createLinearGradient(0, 0, n, n); gr.addColorStop(0, 'rgba(120,160,255,0.18)'); gr.addColorStop(1, 'rgba(120,160,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, n, n);
  });
}

export function dressMap(map: MapDef, th: MapTheme, quality: 'low' | 'medium' | 'high', aniso: number): Dressing {
  const root = new THREE.Group();
  root.name = 'dressing';
  const style = th.style ?? 'lab';
  const R = rng(map.id.length * 977 + map.solids.length);
  const B = map.bounds;
  const updaters: ((t: number, dt: number) => void)[] = [];
  const detail = quality === 'low' ? 0.5 : 1;

  // ---------------------------------------------------------------- materials (one merged mesh each)
  const tint = (c: number, k: number) => new THREE.Color(c).multiplyScalar(k);
  const mats: Record<string, THREE.Material> = {
    trim: new THREE.MeshStandardMaterial({ color: tint(th.wall, 0.32), roughness: 0.55, metalness: 0.8 }),
    pipe: new THREE.MeshStandardMaterial({ color: style === 'foundry' ? 0x5a4234 : 0x59636e, roughness: 0.4, metalness: 0.85 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x14191f, roughness: 0.7, metalness: 0.6 }),
    screen: new THREE.MeshBasicMaterial({ color: tint(th.neutral, 0.55), toneMapped: false }),
    hazard: new THREE.MeshStandardMaterial({ map: hazardTexture(aniso), roughness: 0.8, metalness: 0.2 }),
    frost: new THREE.MeshStandardMaterial({ color: 0xe6f6ff, roughness: 0.95, metalness: 0, emissive: new THREE.Color(0x10202a) }),
    frostDim: new THREE.MeshStandardMaterial({ color: 0x8fa9b8, roughness: 1, metalness: 0 }),
    ice: new THREE.MeshStandardMaterial({ color: 0xbfeaff, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.75, emissive: new THREE.Color(0x0d3346) }),
    glass: new THREE.MeshStandardMaterial({ color: 0x9fe4ff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, emissive: new THREE.Color(0x0b3a52), depthWrite: false, side: THREE.DoubleSide }),
    core: new THREE.MeshBasicMaterial({ color: tint(th.neutral, 0.8), toneMapped: false }),
    rust: new THREE.MeshStandardMaterial({ color: 0x4a3226, roughness: 0.85, metalness: 0.5 }),
    hot: new THREE.MeshBasicMaterial({ color: 0xff8a2a, toneMapped: false }),
    hull: new THREE.MeshStandardMaterial({ color: 0x8c93a6, roughness: 0.5, metalness: 0.7 }),
    hullDark: new THREE.MeshStandardMaterial({ color: 0x2a2f3c, roughness: 0.6, metalness: 0.7 }),
    beacon: new THREE.MeshBasicMaterial({ color: 0xff3344, toneMapped: false }),
    console: new THREE.MeshBasicMaterial({ map: consoleTexture(th.neutral), toneMapped: false }),
    fire: new THREE.MeshBasicMaterial({ map: fireTexture(), toneMapped: false }),
  };
  const buckets = new Map<string, Geo[]>();
  const put = (k: string, g: Geo) => { if (!buckets.has(k)) buckets.set(k, []); buckets.get(k)!.push(g.index ? g.toNonIndexed() : g); };
  const box = (k: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, tile = 2) =>
    put(k, worldBox([Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)], tile));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
  const place = (k: string, g: Geo, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
    g.applyMatrix4(m4.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), one));
    put(k, g);
  };
  /** Cylinder between two points (pipes, chains, struts). */
  const rod = (k: string, a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8) => {
    const d = b.clone().sub(a), len = d.length();
    const g = new THREE.CylinderGeometry(r, r, len, seg, 1, false);
    g.applyMatrix4(m4.compose(a.clone().add(b).multiplyScalar(0.5), q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), one));
    put(k, g);
  };
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  const inside = (x: number, y: number, z: number) => map.solids.some((s) => x > s.min[0] && x < s.max[0] && y > s.min[1] && y < s.max[1] && z > s.min[2] && z < s.max[2]);
  const inBounds = (x: number, z: number) => x > B.minX && x < B.maxX && z > B.minZ && z < B.maxZ;

  // ---------------------------------------------------------------- walls: skirting, pilasters, cornice, pipes, consoles
  for (const s of map.solids) {
    if (s.kind !== 'wall') continue;
    const lintel = s.style === 'lintel';
    const base = lintel ? s.min[1] : Math.max(s.min[1], 0);
    const top = s.max[1];
    for (const [axis, side] of [['x', -1], ['x', 1], ['z', -1], ['z', 1]] as ['x' | 'z', number][]) {
      // face plane and extent along the face
      const f = axis === 'x' ? (side < 0 ? s.min[0] : s.max[0]) : (side < 0 ? s.min[2] : s.max[2]);
      const a0 = axis === 'x' ? s.min[2] : s.min[0], a1 = axis === 'x' ? s.max[2] : s.max[0];
      const len = a1 - a0;
      if (len < 1.5) continue;
      const mid = (a0 + a1) / 2, py = lintel ? base - 0.5 : base + 1.2;
      const px = axis === 'x' ? f + side * 0.5 : mid, pz = axis === 'x' ? mid : f + side * 0.5;
      if (!inBounds(px, pz) || inside(px, py, pz)) continue; // face is not exposed to the play space
      // a slab proud of the face by `d`, spanning [u0,u1] along it and [y0,y1] vertically
      const slab = (k: string, u0: number, u1: number, y0: number, y1: number, d: number, tile = 2) => {
        if (axis === 'x') box(k, f, y0, u0, f + side * d, y1, u1, tile); else box(k, u0, y0, f, u1, y1, f + side * d, tile);
      };
      if (lintel) { slab('trim', a0, a1, base - 0.12, base, 0.06); slab('screen', a0 + 0.2, a1 - 0.2, base - 0.16, base - 0.12, 0.03); continue; }
      slab('trim', a0, a1, base, base + 0.28, 0.07);                            // skirting
      slab('trim', a0, a1, top - 0.3, top, 0.16);                              // cornice
      if (top - base > 4) slab('dark', a0, a1, base + 2.75, base + 2.87, 0.05); // mid band
      if (style === 'cryo') slab('frost', a0, a1, base + 0.28, base + 0.42 + R() * 0.12, 0.035);
      if (style === 'foundry') slab('rust', a0, a1, base + 0.28, base + 0.9, 0.025);
      // pilasters
      const n = Math.max(1, Math.round(len / 4));
      for (let i = 0; i <= n; i++) {
        const u = Math.min(a1 - 0.2, Math.max(a0 + 0.2, a0 + (len * i) / n));
        slab('trim', u - 0.18, u + 0.18, base + 0.28, top - 0.3, 0.13);
        if (style !== 'lab' || s.style === 'outer') slab('screen', u - 0.03, u + 0.03, base + 0.5, base + 1.6, 0.15); // small status light in the pilaster
      }
      // overhead pipe runs and wall consoles on perimeter walls
      if (s.style === 'outer' && len > 8 && top > 7.4) {
        for (const [y, r] of [[top - 2.4, 0.14], [top - 2.0, 0.09], [top - 1.7, 0.09]] as [number, number][]) {
          const o = side * (0.22 + r);
          const A = axis === 'x' ? V(f + o, y, a0 + 0.2) : V(a0 + 0.2, y, f + o), Bv = axis === 'x' ? V(f + o, y, a1 - 0.2) : V(a1 - 0.2, y, f + o);
          rod('pipe', A, Bv, r);
        }
        for (let u = a0 + 1.5; u < a1 - 1; u += 3) slab('dark', u - 0.08, u + 0.08, top - 2.7, top - 1.5, 0.5);
        for (let u = a0 + 4; u < a1 - 3; u += 9 / detail) {
          slab('dark', u - 0.7, u + 0.7, 1.0, 1.9, 0.09);
          const ry = axis === 'x' ? (side > 0 ? Math.PI / 2 : -Math.PI / 2) : (side > 0 ? 0 : Math.PI);
          const g = new THREE.PlaneGeometry(1.1, 0.6);
          if (axis === 'x') place('console', g, f + side * 0.1, 1.45, u, 0, ry, 0); else place('console', g, u, 1.45, f + side * 0.1, 0, ry, 0);
        }
      }
    }
  }

  // ---------------------------------------------------------------- walkway edges: painted hazard stripes on the top surface
  for (const s of map.solids) {
    if (s.kind !== 'walkway' || s.style === 'bridge') continue;
    const y = s.max[1] + 0.006, w = 0.2;
    const lx = s.max[0] - s.min[0], lz = s.max[2] - s.min[2];
    if (lx >= lz) { box('hazard', s.min[0], y - 0.005, s.min[2], s.max[0], y, s.min[2] + w, 1); box('hazard', s.min[0], y - 0.005, s.max[2] - w, s.max[0], y, s.max[2], 1); }
    else { box('hazard', s.min[0], y - 0.005, s.min[2], s.min[0] + w, y, s.max[2], 1); box('hazard', s.max[0] - w, y - 0.005, s.min[2], s.max[0], y, s.max[2], 1); }
  }

  // ---------------------------------------------------------------- team insignia on each base floor
  for (const team of [0, 1]) {
    const sp = map.spawns.filter((s) => s.team === team);
    if (!sp.length) continue;
    const cx = sp.reduce((a, s) => a + s.pos.x, 0) / sp.length, cz = sp.reduce((a, s) => a + s.pos.z, 0) / sp.length, cy = sp[0].pos.y;
    const toward = Math.sign(-cz) || 1;
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 5.5), new THREE.MeshStandardMaterial({ map: insigniaTexture(team), transparent: true, roughness: 0.7, metalness: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    decal.rotation.set(-Math.PI / 2, 0, toward > 0 ? Math.PI : 0);
    decal.position.set(cx, cy + 0.015, cz + toward * 4.5);
    root.add(decal);
  }

  // ---------------------------------------------------------------- ceiling machinery (indoor maps)
  const wallTop = Math.max(...map.solids.filter((s) => s.kind === 'wall').map((s) => s.max[1]), 10);
  const ceil = wallTop + 1; // girder height used by the base builder
  if (th.sky === 'ceiling') {
    for (const x of [B.minX * 0.62, B.maxX * 0.62]) {
      box('trim', x - 0.75, ceil - 1.5, B.minZ + 2, x + 0.75, ceil - 0.6, B.maxZ - 2, 3); // ventilation duct
      for (let z = B.minZ + 3; z < B.maxZ - 2; z += 3) box('dark', x - 0.82, ceil - 1.56, z - 0.07, x + 0.82, ceil - 0.54, z + 0.07);
      for (let z = B.minZ + 6; z < B.maxZ - 4; z += 10) rod('dark', V(x, ceil - 0.6, z), V(x, ceil + 0.3, z), 0.05, 6);
    }
    // sagging cable bundles between the girders
    for (let i = 0; i < 10 * detail; i++) {
      const x0 = B.minX + 4 + R() * (B.maxX - B.minX - 8), z0 = B.minZ + 4 + R() * (B.maxZ - B.minZ - 8);
      const x1 = x0 + (R() - 0.5) * 14, z1 = z0 + (R() - 0.5) * 6, sag = 1 + R() * 1.6;
      const curve = new THREE.CatmullRomCurve3([V(x0, ceil, z0), V((x0 + x1) / 2, ceil - sag, (z0 + z1) / 2), V(x1, ceil, z1)]);
      put('dark', new THREE.TubeGeometry(curve, 16, 0.035 + R() * 0.03, 5, false));
    }
  }

  // ---------------------------------------------------------------- style set pieces
  const handled = new Set<SolidDef>();
  let liquids = false;
  const liquidMats: THREE.MeshBasicMaterial[] = [];

  if (style === 'cryo') {
    // cryo tanks: plinth + cap at the full collision footprint, corner posts, glass cylinder with a glowing core
    for (const s of map.solids) if (s.style === 'tank') {
      handled.add(s);
      const [x0, y0, z0] = s.min, [x1, y1, z1] = s.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const r = Math.min(x1 - x0, z1 - z0) / 2 - 0.06;
      box('trim', x0, y0, z0, x1, y0 + 0.45, z1); box('trim', x0, y1 - 0.4, z0, x1, y1, z1);
      box('screen', x0 - 0.01, y0 + 0.3, z0 - 0.01, x1 + 0.01, y0 + 0.36, z1 + 0.01);
      for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) box('trim', px - (px === x0 ? 0 : 0.14), y0 + 0.45, pz - (pz === z0 ? 0 : 0.14), px + (px === x0 ? 0.14 : 0), y1 - 0.4, pz + (pz === z0 ? 0.14 : 0));
      place('glass', new THREE.CylinderGeometry(r, r, y1 - y0 - 0.85, 20, 1, true), cx, (y0 + y1) / 2 + 0.025, cz);
      place('core', new THREE.CylinderGeometry(r * 0.32, r * 0.32, y1 - y0 - 0.85, 12, 1, true), cx, (y0 + y1) / 2 + 0.025, cz);
      place('frost', new THREE.CylinderGeometry(r * 0.9, r, 0.25, 16), cx, y0 + 0.57, cz);
      for (let k = 0; k < 4; k++) rod('pipe', V(cx + (k < 2 ? -1 : 1) * 0.3, y1, cz + (k % 2 ? -1 : 1) * 0.3), V(cx + (k < 2 ? -1 : 1) * 0.3, ceil - 0.2, cz + (k % 2 ? -1 : 1) * 0.3), 0.06, 6);
    }
    // icicles under lintels, bridges and mezzanine edges
    const icicles = (x0: number, x1: number, z0: number, z1: number, y: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const h = 0.18 + R() * 0.6, rr = 0.03 + R() * 0.05;
        place('ice', new THREE.ConeGeometry(rr, h, 5), x0 + R() * (x1 - x0), y - h / 2, z0 + R() * (z1 - z0), Math.PI, 0, 0);
      }
    };
    for (const s of map.solids) {
      const lx = s.max[0] - s.min[0], lz = s.max[2] - s.min[2];
      if (s.style === 'lintel') icicles(s.min[0], s.max[0], s.min[2], s.max[2], s.min[1], Math.round((lx + lz) * 1.5 * detail));
      if (s.kind === 'walkway' && s.min[1] > 1) {
        for (const z of [s.min[2], s.max[2]]) if (lx > lz) icicles(s.min[0], s.max[0], z - 0.05, z + 0.05, s.min[1], Math.round(lx * detail));
        for (const x of [s.min[0], s.max[0]]) if (lz >= lx) icicles(x - 0.05, x + 0.05, s.min[2], s.max[2], s.min[1], Math.round(lz * detail));
      }
      if (s.style === 'bridge') for (const x of [s.min[0], s.max[0]]) icicles(x - 0.05, x + 0.05, s.min[2], s.max[2], s.min[1], Math.round(lz * 2 * detail));
    }
    // coolant feed pipes along the trench lips, frost drifts on the trench floor edges
    for (const s of map.solids) if (s.kind === 'floor' && s.style === 'pit') {
      for (const z of [s.min[2] + 0.12, s.max[2] - 0.12]) rod('pipe', V(s.min[0] + 0.5, -0.35, z), V(s.max[0] - 0.5, -0.35, z), 0.11);
      for (const z of [s.min[2], s.max[2] - 0.3]) box('frostDim', s.min[0], s.max[1], z, s.max[0], s.max[1] + 0.04, z + 0.3);
    }
    // coolant surface over each hazard
    for (const h of map.hazards) {
      const tex = coolantTexture(); tex.repeat.set(2, 2);
      const m = new THREE.MeshBasicMaterial({ map: tex, color: 0x9fe8ff, transparent: true, opacity: 0.8, toneMapped: false, depthWrite: false });
      liquidMats.push(m);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(h.radius, 48), m);
      disc.rotation.x = -Math.PI / 2; disc.position.set(h.center.x, h.center.y + 0.03, h.center.z);
      root.add(disc);
      const rim = new THREE.Mesh(new THREE.RingGeometry(h.radius, h.radius + 0.45, 48), mats.frost);
      rim.rotation.x = -Math.PI / 2; rim.position.set(h.center.x, h.center.y + 0.02, h.center.z);
      root.add(rim);
    }
    liquids = true;
    updaters.push((t) => { for (const m of liquidMats) { m.map!.offset.set(t * 0.03, t * 0.017); m.opacity = 0.72 + 0.08 * Math.sin(t * 1.7); } });
  }

  if (style === 'foundry') {
    // molten metal surfaces
    for (const l of map.liquids ?? []) {
      const tex = lavaTexture(); tex.repeat.set((l.max[0] - l.min[0]) / 6, (l.max[1] - l.min[1]) / 6);
      const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
      liquidMats.push(m);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(l.max[0] - l.min[0], l.max[1] - l.min[1]), m);
      plane.rotation.x = -Math.PI / 2; plane.position.set((l.min[0] + l.max[0]) / 2, l.y, (l.min[1] + l.max[1]) / 2);
      root.add(plane);
      // glowing heat line where the metal meets the channel walls
      box('hot', l.min[0], l.y, l.min[1], l.max[0], l.y + 0.12, l.min[1] + 0.03);
      box('hot', l.min[0], l.y, l.max[1] - 0.03, l.max[0], l.y + 0.12, l.max[1]);
      liquids = true;
    }
    updaters.push((t) => { liquidMats.forEach((m, i) => { m.map!.offset.set(t * 0.05 + i, Math.sin(t * 0.3) * 0.05); const k = 0.85 + 0.15 * Math.sin(t * 2.2 + i); m.color.setRGB(k, k * 0.92, k * 0.85); }); });
    // furnace mouths on the long side walls of the corridors
    for (const s of map.solids) if (s.kind === 'wall' && s.style === 'outer') {
      const lz = s.max[2] - s.min[2], lx = s.max[0] - s.min[0];
      if (lz < lx) continue; // only the side (x) walls
      const f = s.min[0] < 0 ? s.max[0] : s.min[0], side = s.min[0] < 0 ? 1 : -1;
      for (const z of [-14, 14]) {
        if (z < s.min[2] || z > s.max[2]) continue;
        box('rust', f, 0, z - 1.8, f + side * 0.45, 3.4, z + 1.8);                    // frame
        place('fire', new THREE.PlaneGeometry(2.6, 2.1), f + side * 0.46, 1.55, z, 0, side > 0 ? Math.PI / 2 : -Math.PI / 2, 0); // glowing mouth
        for (let k = -1; k <= 1; k += 0.5) box('dark', f + side * 0.47, 0.45, z + k * 1.2 - 0.05, f + side * 0.56, 2.65, z + k * 1.2 + 0.05); // grille
        box('dark', f + side * 0.47, 1.5, z - 1.3, f + side * 0.56, 1.6, z + 1.3);
        box('rust', f, 3.4, z - 1.2, f + side * 0.9, 8, z + 1.2);                     // flue up the wall
      }
    }
    // overhead crane rails and crucibles on chains above the channel (well above head height)
    for (const z of [-7, 7]) { box('rust', B.minX + 1, ceil - 1.2, z - 0.25, B.maxX - 1, ceil - 0.7, z + 0.25, 3); box('dark', B.minX + 1, ceil - 1.3, z - 0.4, B.maxX - 1, ceil - 1.2, z + 0.4, 3); }
    for (const [x, tilt] of [[-6, 0.18], [6, -0.12]] as [number, number][]) {
      const y = ceil - 3.4;
      box('rust', x - 1.2, ceil - 1.3, -7.3, x + 1.2, ceil - 0.9, 7.3); // trolley beam across the rails
      for (const dz of [-0.7, 0.7]) rod('dark', V(x, ceil - 1.3, dz), V(x, y + 1.1, dz * 1.3), 0.05, 5);
      place('rust', new THREE.CylinderGeometry(1.15, 0.8, 1.6, 16, 1, true), x, y, 0, 0, 0, tilt);
      place('rust', new THREE.CylinderGeometry(0.8, 0.8, 0.1, 16), x - Math.sin(tilt) * 0.8, y - 0.8, 0, 0, 0, tilt);
      place('hot', new THREE.CircleGeometry(1.05, 16), x + Math.sin(tilt) * 0.7, y + 0.7, 0, -Math.PI / 2 + 0, 0, tilt);
    }
  }

  if (style === 'orbital') {
    // nebula sky and a large planet below the horizon
    const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 32, 16), new THREE.MeshBasicMaterial({ map: nebulaTexture(), side: THREE.BackSide, fog: false, depthWrite: false }));
    sky.renderOrder = -2;
    sky.frustumCulled = false;
    sky.onBeforeRender = (_r, _s, cam) => { sky.position.copy(cam.position); }; // never reaches the far plane
    root.add(sky);
    const planet = new THREE.Mesh(new THREE.SphereGeometry(150, 64, 40), new THREE.MeshBasicMaterial({ map: planetTexture(), color: 0xb8c4dc, fog: false }));
    planet.rotation.set(0.35, 0, 0.25);
    planet.position.set(-60, -150, 220); // within the camera's far plane (260)
    root.add(planet);
    // hull under every floor slab: inset belly plates, ribs and a keel beam
    for (const s of map.solids) if (s.kind === 'floor') {
      const [x0, y0, z0] = s.min, [x1, , z1] = s.max;
      box('hullDark', x0 + 0.6, y0 - 1.1, z0 + 0.6, x1 - 0.6, y0, z1 - 0.6, 3);
      box('hull', x0 + 1.6, y0 - 1.9, z0 + 1.6, x1 - 1.6, y0 - 1.1, z1 - 1.6, 3);
      const lx = x1 - x0, lz = z1 - z0;
      if (lx > lz) for (let x = x0 + 2; x < x1 - 1; x += 4) box('trim', x - 0.15, y0 - 1.6, z0 + 0.3, x + 0.15, y0, z1 - 0.3);
      else for (let z = z0 + 2; z < z1 - 1; z += 4) box('trim', x0 + 0.3, y0 - 1.6, z - 0.15, x1 - 0.3, y0, z + 0.15);
      box('screen', x0 + 0.6, y0 - 0.3, z0 + 0.55, x1 - 0.6, y0 - 0.22, z0 + 0.6);
      box('screen', x0 + 0.6, y0 - 0.3, z1 - 0.6, x1 - 0.6, y0 - 0.22, z1 - 0.55);
    }
    // antenna masts with beacons at the outer corners of the team decks (outside the walkable area)
    const beacons: THREE.Vector3[] = [];
    for (const s of map.solids) if (s.kind === 'floor' && Math.abs(s.min[2] + s.max[2]) > 40) {
      const zo = Math.abs(s.min[2]) > Math.abs(s.max[2]) ? s.min[2] - 0.5 : s.max[2] + 0.5;
      for (const x of [s.min[0] - 0.5, s.max[0] + 0.5]) {
        rod('hull', V(x, -2, zo), V(x, 9, zo), 0.14, 8);
        rod('trim', V(x, 5, zo), V(x - Math.sign(x) * 0.01 + Math.sign(x) * 2.2, 5, zo), 0.05, 5);
        rod('trim', V(x, 7, zo), V(x + Math.sign(x) * 1.5, 7, zo), 0.05, 5);
        beacons.push(V(x, 9.15, zo));
      }
    }
    for (const p of beacons) place('beacon', new THREE.SphereGeometry(0.16, 8, 6), p.x, p.y, p.z);
    updaters.push((t) => { (mats.beacon as THREE.MeshBasicMaterial).color.setHex(Math.sin(t * 3) > 0.6 ? 0xff3344 : 0x330608); });
    // solar arrays on booms off the side platforms and behind each team deck
    const solar = new THREE.MeshStandardMaterial({ map: solarTexture(), color: 0xffffff, roughness: 0.35, metalness: 0.6, emissive: new THREE.Color(0x060c20), side: THREE.DoubleSide });
    const panels: Geo[] = [];
    const panel = (cx: number, cy: number, cz: number, w: number, d: number, tiltX: number, tiltZ: number) => {
      const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2);
      g.applyMatrix4(m4.compose(V(cx, cy, cz), q.setFromEuler(e.set(tiltX, 0, tiltZ)), one));
      panels.push(g);
    };
    for (const sx of [-1, 1]) {
      rod('hull', V(sx * 30, -1.2, 0), V(sx * 62, -3.5, 0), 0.3, 8);
      for (const x of [38, 46, 54]) for (const sz of [-1, 1]) panel(sx * x, -1.6 - (x - 30) * 0.07, sz * 4.6, 7, 8, sz * 0.25, 0);
    }
    for (const sz of [-1, 1]) {
      rod('hull', V(0, -1.2, sz * 44), V(0, -4, sz * 72), 0.3, 8);
      for (const z of [52, 62]) for (const sx of [-1, 1]) panel(sx * 5, -2 - (z - 44) * 0.08, sz * z, 8, 7, 0, sx * 0.3);
    }
    root.add(new THREE.Mesh(mergeGeometries(panels, false)!, solar));
  }

  if (style === 'lab') {
    // cable trays and conduit on the reactor-facing floor edges of the pit
    for (const s of map.solids) if (s.kind === 'floor' && s.style === 'pit') {
      for (const z of [s.min[2] + 0.1, s.max[2] - 0.1]) rod('pipe', V(s.min[0] + 0.4, s.max[1] + 0.25, z), V(s.max[0] - 0.4, s.max[1] + 0.25, z), 0.08);
    }
  }

  // ---------------------------------------------------------------- merge static detail
  for (const [k, list] of buckets) {
    const g = mergeGeometries(list, false);
    if (!g) continue;
    const mesh = new THREE.Mesh(g, mats[k]);
    mesh.receiveShadow = k !== 'screen' && k !== 'hot';
    mesh.name = `dress_${k}`;
    if (k === 'glass') mesh.renderOrder = 2;
    root.add(mesh);
  }

  // ---------------------------------------------------------------- particles (CPU-updated, one draw call)
  type Emit = { n: number; color: number; size: number; opacity: number; spawn: (p: Float32Array, i: number) => void; vel: (p: Float32Array, v: Float32Array, i: number, dt: number, t: number) => boolean };
  let emit: Emit | null = null;
  const pit = map.solids.find((s) => s.kind === 'floor' && s.style === 'pit');
  if (style === 'foundry' && map.liquids?.length) {
    const L = map.liquids;
    emit = {
      n: Math.round(160 * detail), color: 0xffa040, size: 0.09, opacity: 1,
      spawn: (p, i) => { const l = L[Math.floor(R() * L.length)]; p[i] = l.min[0] + R() * (l.max[0] - l.min[0]); p[i + 1] = l.y + R() * 0.3; p[i + 2] = l.min[1] + R() * (l.max[1] - l.min[1]); },
      vel: (p, v, i, dt, t) => { p[i] += (Math.sin(t * 2 + i) * 0.3) * dt; p[i + 1] += (1.2 + (i % 7) * 0.25) * dt; p[i + 2] += Math.cos(t * 1.7 + i) * 0.3 * dt; return p[i + 1] < 6 + (i % 5); },
    };
  } else if (style === 'cryo' && pit) {
    emit = {
      n: Math.round(70 * detail), color: 0xdff6ff, size: 1.6, opacity: 0.16,
      spawn: (p, i) => { p[i] = pit.min[0] + 2 + R() * (pit.max[0] - pit.min[0] - 4); p[i + 1] = pit.max[1] + R() * 0.5; p[i + 2] = pit.min[2] + R() * (pit.max[2] - pit.min[2]); },
      vel: (p, v, i, dt, t) => { p[i] += Math.sin(t * 0.4 + i) * 0.25 * dt; p[i + 1] += 0.35 * dt; p[i + 2] += Math.cos(t * 0.3 + i) * 0.35 * dt; return p[i + 1] < 1.8; },
    };
  } else if (style === 'lab' && map.reactor) {
    const rc = map.reactor;
    emit = {
      n: Math.round(90 * detail), color: th.neutral, size: 0.12, opacity: 0.9,
      spawn: (p, i) => { const a = R() * Math.PI * 2, r = 2.6 + R() * 3; p[i] = rc.pos.x + Math.cos(a) * r; p[i + 1] = rc.pos.y - 1.5 + R() * 2; p[i + 2] = rc.pos.z + Math.sin(a) * r; },
      vel: (p, v, i, dt) => { const dx = p[i] - rc.pos.x, dz = p[i + 2] - rc.pos.z; p[i] += -dz * 0.25 * dt; p[i + 2] += dx * 0.25 * dt; p[i + 1] += 0.7 * dt; return p[i + 1] < rc.pos.y + rc.height + 2; },
    };
  }
  if (emit) {
    const E = emit, pos = new Float32Array(E.n * 3), vel = new Float32Array(E.n * 3);
    for (let i = 0; i < E.n * 3; i += 3) { E.spawn(pos, i); pos[i + 1] += R() * 3; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTexture(), color: E.color, size: E.size, transparent: true, opacity: E.opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    pts.frustumCulled = false;
    root.add(pts);
    updaters.push((t, dt) => {
      for (let i = 0; i < E.n * 3; i += 3) if (!E.vel(pos, vel, i, dt, t)) E.spawn(pos, i);
      g.attributes.position.needsUpdate = true;
    });
  }

  let last = -1;
  return {
    root,
    liquids,
    handles: (s) => handled.has(s),
    update(t: number) {
      const dt = last < 0 ? 0 : Math.min(0.1, Math.max(0, t - last));
      last = t;
      for (const u of updaters) u(t, dt);
    },
  };
}

export const TEAM_COLORS = { BLUE, ORANGE };
