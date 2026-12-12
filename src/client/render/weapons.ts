import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { WeaponId } from '../../shared/loadout';
import { RETICLES, SKINS, type Reticle, type WeaponSkin } from '../../shared/cosmetics';
import { authoredWeapon, fitAuthoredWeapon } from './weaponSlots';

/**
 * Procedural weapon models for every gun and the knife (built from primitives for RIFTBREAK; no
 * external assets). Sights are modelled open: a holographic sight is a thin frame around a
 * transparent pane carrying the reticle, so aiming down sights looks *through* the optic.
 *
 * `sight` describes where the sight line is in the weapon's local space so the first-person
 * camera can line the reticle up with the exact screen centre (where shots go).
 */
export interface WeaponModel {
  group: THREE.Group;
  /** Part animated during reloads (magazine / pump), if any. */
  mag: THREE.Object3D | null;
  magRest: THREE.Vector3;
  muzzle: THREE.Object3D;
  /** Sight centre (y, z) in weapon space, and the eye distance behind it when fully aimed. */
  sight: { y: number; z: number; eye: number };
  /** Where the first-person hands grip the weapon: [trigger hand, support hand]. */
  hands: [THREE.Vector3, THREE.Vector3 | null];
}

const rbox = (w: number, h: number, d: number, r = 0.01) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2));
const cyl = (r: number, l: number, seg: number) => { const g = new THREE.CylinderGeometry(r, r, l, seg); g.rotateX(Math.PI / 2); return g; };

const cache = new Map<string, THREE.Material>();
function m(key: string, make: () => THREE.Material) { let x = cache.get(key); if (!x) { x = make(); cache.set(key, x); } return x; }

interface Mats { body: THREE.Material; poly: THREE.Material; accent: THREE.Material; glow: THREE.Material; glowColor: number }
function skinMats(skin: WeaponSkin, teamGlow: number): Mats {
  const glowColor = skin.glow ?? teamGlow;
  return {
    body: m(`b:${skin.id}`, () => new THREE.MeshStandardMaterial({ color: skin.body, roughness: 0.38, metalness: skin.metal })),
    poly: m(`p:${skin.id}`, () => new THREE.MeshStandardMaterial({ color: skin.poly, roughness: 0.7, metalness: 0.15 })),
    accent: m(`a:${skin.id}`, () => new THREE.MeshStandardMaterial({ color: skin.accent, roughness: 0.25, metalness: 0.95 })),
    glow: m(`g:${glowColor}`, () => new THREE.MeshBasicMaterial({ color: glowColor, toneMapped: false })),
    glowColor,
  };
}

// ------------------------------------------------------------------ reticles
const reticleTex = new Map<string, THREE.Texture>();
export function reticleTexture(r: Reticle): THREE.Texture {
  let t = reticleTex.get(r.id);
  if (t) return t;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = g.fillStyle = r.color; g.shadowColor = r.color; g.shadowBlur = 6; g.lineWidth = 4; g.lineCap = 'round';
  const dot = (rad: number) => { g.beginPath(); g.arc(64, 64, rad, 0, Math.PI * 2); g.fill(); };
  if (r.shape === 'dot') dot(5);
  else if (r.shape === 'ring') { dot(3.5); g.beginPath(); g.arc(64, 64, 26, 0, Math.PI * 2); g.stroke(); }
  else if (r.shape === 'chevron') { g.beginPath(); g.moveTo(46, 82); g.lineTo(64, 62); g.lineTo(82, 82); g.stroke(); dot(2.5); }
  else { for (const [x0, y0, x1, y1] of [[64, 34, 64, 54], [64, 74, 64, 94], [34, 64, 54, 64], [74, 64, 94, 64]]) { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); } dot(2.5); }
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  reticleTex.set(r.id, t);
  return t;
}

/** Objects added to `g` by `f` (used to remember which parts make up the optic). */
const sightParts = new WeakMap<THREE.Group, Set<THREE.Object3D>>();
function asSight<T>(g: THREE.Group, f: () => T): T {
  const n0 = g.children.length;
  const r = f();
  let set = sightParts.get(g);
  if (!set) sightParts.set(g, (set = new Set()));
  for (const c of g.children.slice(n0)) set.add(c);
  return r;
}

function holoSight(g: THREE.Group, M: Mats, y0: number, z: number, reticle: Reticle, scale = 1): number {
  const w = 0.056 * scale, h = 0.046 * scale, d = 0.014;
  const cy = y0 + 0.006 + h / 2;
  g.add(mk(rbox(w + 0.01, 0.012, 0.07, 0.004), M.poly, 0, y0 + 0.003, z + 0.01)); // mount
  // open hood: two side posts and a top bar - nothing solid crosses the sight line
  for (const s of [-1, 1]) g.add(mk(new THREE.BoxGeometry(0.004, h + 0.004, d), M.body, s * (w / 2 + 0.002), cy, z));
  g.add(mk(new THREE.BoxGeometry(w + 0.008, 0.004, d + 0.004), M.body, 0, cy + h / 2 + 0.003, z));
  g.add(mk(new THREE.BoxGeometry(w + 0.01, 0.004, d), M.glow, 0, y0 + 0.008, z - 0.008));
  // faintly tinted glass + reticle projected on it
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m('glass', () => new THREE.MeshBasicMaterial({ color: 0x88c8ff, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide })));
  glass.position.set(0, cy, z); g.add(glass);
  const ret = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.9, w * 0.9), new THREE.MeshBasicMaterial({ map: reticleTexture(reticle), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide }));
  ret.position.set(0, cy, z - 0.001); g.add(ret);
  return cy;
}

function scopeSight(g: THREE.Group, M: Mats, y0: number, z: number, seg: number): number {
  const cy = y0 + 0.042;
  g.add(mk(cyl(0.02, 0.2, seg), M.body, 0, cy, z - 0.06));
  g.add(mk(cyl(0.027, 0.05, seg), M.body, 0, cy, z - 0.18)); // objective bell
  g.add(mk(cyl(0.024, 0.04, seg), M.poly, 0, cy, z + 0.05)); // eyepiece
  for (const rz of [z - 0.1, z + 0.0]) g.add(mk(rbox(0.03, 0.032, 0.016, 0.004), M.poly, 0, y0 + 0.02, rz)); // rings
  const lensMat = m('lens', () => new THREE.MeshBasicMaterial({ color: 0x3a6a9a, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
  for (const [r, lz] of [[0.024, z - 0.205], [0.021, z + 0.07]] as const) {
    const l = new THREE.Mesh(new THREE.CircleGeometry(r, seg), lensMat); l.position.set(0, cy, lz); g.add(l);
  }
  g.add(mk(new THREE.TorusGeometry(0.027, 0.003, 6, seg), M.glow, 0, cy, z - 0.206));
  return cy;
}

function ironSights(g: THREE.Group, M: Mats, y0: number, zRear: number, zFront: number): number {
  const top = y0 + 0.018;
  for (const s of [-1, 1]) g.add(mk(new THREE.BoxGeometry(0.008, 0.018, 0.008), M.body, s * 0.009, y0 + 0.009, zRear));
  g.add(mk(new THREE.BoxGeometry(0.005, 0.016, 0.008), M.body, 0, y0 + 0.006, zFront));
  g.add(mk(new THREE.SphereGeometry(0.0028, 8, 6), M.glow, 0, top - 0.002, zFront));
  for (const s of [-1, 1]) g.add(mk(new THREE.SphereGeometry(0.0022, 8, 6), M.glow, s * 0.009, top - 0.003, zRear - 0.004));
  return top - 0.003;
}

function mk(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; return o;
}

function coils(g: THREE.Group, M: Mats, r: number, y: number, z0: number, n: number, step: number, seg: number) {
  for (let i = 0; i < n; i++) { const c = new THREE.Mesh(new THREE.TorusGeometry(r, 0.006, 6, seg), M.glow); c.position.set(0, y, z0 - i * step); g.add(c); }
}

function muzzleAt(g: THREE.Group, y: number, z: number): THREE.Object3D {
  const o = new THREE.Object3D(); o.name = 'muzzle'; o.position.set(0, y, z); g.add(o); return o;
}

export interface WeaponOpts { teamGlow: number; skin?: number; reticle?: number; firstPerson?: boolean }

export function buildWeapon(id: WeaponId, o: WeaponOpts): WeaponModel {
  const skin = SKINS[o.skin ?? 0] ?? SKINS[0];
  const reticle = RETICLES[o.reticle ?? 0] ?? RETICLES[0];
  const M = skinMats(skin, o.teamGlow);
  const seg = o.firstPerson ? 16 : 8;
  const g = new THREE.Group();
  let mag: THREE.Object3D | null = null;
  let muzzle: THREE.Object3D;
  let sight = { y: 0.1, z: 0, eye: 0.3 };
  let hands: [THREE.Vector3, THREE.Vector3 | null] = [new THREE.Vector3(0.03, -0.09, 0.2), new THREE.Vector3(-0.02, -0.09, -0.25)];
  const magBox = (w: number, h: number, d: number, y: number, z: number, tilt = -0.15) => {
    const mm = mk(rbox(w, h, d, 0.006), M.poly, 0, y, z); mm.rotation.x = tilt;
    mm.add(mk(new THREE.BoxGeometry(w + 0.002, 0.016, 0.016), M.glow, 0, h / 2 - 0.03, 0));
    g.add(mm); return mm;
  };
  const grip = (z: number, y = -0.1) => { const gr = mk(rbox(0.045, 0.12, 0.05), M.poly, 0, y, z); gr.rotation.x = 0.3; g.add(gr); };

  switch (id) {
    case 'vk7': default: {
      g.add(mk(rbox(0.07, 0.1, 0.4, 0.012), M.body, 0, 0, 0));
      g.add(mk(rbox(0.06, 0.035, 0.36, 0.008), M.accent, 0, 0.065, -0.01));
      g.add(mk(rbox(0.062, 0.075, 0.3), M.body, 0, 0.005, -0.34));
      for (let i = 0; i < 4; i++) g.add(mk(new THREE.BoxGeometry(0.064, 0.012, 0.035), M.poly, 0, 0.03, -0.25 - i * 0.055));
      coils(g, M, 0.043, 0.005, -0.27, 3, 0.07, seg);
      g.add(mk(cyl(0.014, 0.18, seg), M.accent, 0, 0.005, -0.56));
      g.add(mk(cyl(0.022, 0.06, seg), M.body, 0, 0.005, -0.66));
      grip(0.1);
      mag = magBox(0.045, 0.15, 0.075, -0.11, -0.08);
      g.add(mk(rbox(0.05, 0.07, 0.22, 0.012), M.poly, 0, -0.01, 0.3));
      g.add(mk(rbox(0.055, 0.1, 0.05, 0.012), M.body, 0, -0.025, 0.42));
      sight = { y: asSight(g, () => holoSight(g, M, 0.083, 0.02, reticle)), z: 0.02, eye: 0.34 };
      muzzle = muzzleAt(g, 0.005, -0.7);
      break;
    }
    case 'rk9': {
      g.add(mk(rbox(0.065, 0.09, 0.3, 0.012), M.body, 0, 0, 0));
      g.add(mk(rbox(0.055, 0.03, 0.26, 0.008), M.accent, 0, 0.058, 0));
      g.add(mk(rbox(0.058, 0.065, 0.16), M.body, 0, 0.0, -0.22));
      coils(g, M, 0.038, 0.0, -0.18, 2, 0.06, seg);
      g.add(mk(cyl(0.013, 0.1, seg), M.accent, 0, 0.0, -0.34));
      g.add(mk(cyl(0.019, 0.04, seg), M.body, 0, 0.0, -0.4));
      grip(0.08);
      mag = magBox(0.035, 0.22, 0.05, -0.15, -0.05, -0.05);
      // skeleton stock: two rails and a butt pad
      for (const y of [0.02, -0.03]) g.add(mk(rbox(0.012, 0.012, 0.2, 0.004), M.accent, 0, y, 0.24));
      g.add(mk(rbox(0.04, 0.08, 0.025, 0.008), M.poly, 0, -0.005, 0.34));
      sight = { y: asSight(g, () => holoSight(g, M, 0.073, 0.03, reticle, 0.9)), z: 0.03, eye: 0.33 };
      hands = [new THREE.Vector3(0.03, -0.09, 0.18), new THREE.Vector3(-0.02, -0.08, -0.2)];
      muzzle = muzzleAt(g, 0.0, -0.43);
      break;
    }
    case 'ls3': {
      g.add(mk(rbox(0.07, 0.1, 0.48, 0.012), M.body, 0, 0, 0));
      g.add(mk(rbox(0.058, 0.03, 0.44, 0.008), M.accent, 0, 0.062, 0));
      g.add(mk(rbox(0.058, 0.07, 0.36), M.body, 0, 0.0, -0.42));
      coils(g, M, 0.04, 0.0, -0.33, 4, 0.065, seg);
      g.add(mk(cyl(0.013, 0.32, seg), M.accent, 0, 0.0, -0.76));
      g.add(mk(cyl(0.024, 0.08, seg), M.body, 0, 0.0, -0.94));
      grip(0.12);
      mag = magBox(0.045, 0.1, 0.07, -0.085, -0.06);
      g.add(mk(rbox(0.05, 0.09, 0.26, 0.012), M.poly, 0, -0.02, 0.36));
      g.add(mk(rbox(0.04, 0.035, 0.16, 0.01), M.poly, 0, 0.045, 0.34)); // cheek rest
      g.add(mk(rbox(0.055, 0.12, 0.04, 0.012), M.body, 0, -0.03, 0.5));
      sight = { y: asSight(g, () => scopeSight(g, M, 0.077, 0.02, seg)), z: 0.09, eye: 0.14 };
      hands = [new THREE.Vector3(0.03, -0.09, 0.22), new THREE.Vector3(-0.02, -0.09, -0.32)];
      muzzle = muzzleAt(g, 0.0, -0.99);
      break;
    }
    case 'bv12': {
      g.add(mk(rbox(0.085, 0.11, 0.38, 0.014), M.body, 0, 0, 0));
      g.add(mk(rbox(0.07, 0.025, 0.34, 0.008), M.accent, 0, 0.065, 0));
      g.add(mk(cyl(0.028, 0.5, seg), M.body, 0, 0.022, -0.42));   // barrel
      g.add(mk(cyl(0.019, 0.42, seg), M.poly, 0, -0.035, -0.38)); // tube magazine
      coils(g, M, 0.033, 0.022, -0.3, 2, 0.12, seg);
      g.add(mk(cyl(0.034, 0.05, seg), M.accent, 0, 0.022, -0.66));
      const pump = mk(rbox(0.06, 0.05, 0.16, 0.012), M.poly, 0, -0.035, -0.3); g.add(pump);
      mag = pump;
      grip(0.1);
      g.add(mk(rbox(0.06, 0.09, 0.24, 0.014), M.poly, 0, -0.02, 0.3));
      g.add(mk(rbox(0.065, 0.12, 0.04, 0.012), M.body, 0, -0.03, 0.42));
      sight = { y: asSight(g, () => holoSight(g, M, 0.078, 0.04, reticle)), z: 0.04, eye: 0.34 };
      hands = [new THREE.Vector3(0.03, -0.09, 0.2), new THREE.Vector3(-0.02, -0.11, -0.3)];
      muzzle = muzzleAt(g, 0.022, -0.7);
      break;
    }
    case 'bx3': {
      g.add(mk(rbox(0.075, 0.105, 0.42, 0.012), M.body, 0, 0, 0));
      g.add(mk(rbox(0.062, 0.03, 0.38, 0.008), M.accent, 0, 0.066, -0.01));
      g.add(mk(rbox(0.07, 0.085, 0.3, 0.008), M.body, 0, 0.0, -0.36)); // boxy shroud
      for (let i = 0; i < 3; i++) g.add(mk(new THREE.BoxGeometry(0.074, 0.01, 0.06), M.glow, 0, 0.026 - i * 0.022, -0.36));
      g.add(mk(cyl(0.014, 0.16, seg), M.accent, 0, 0.0, -0.58));
      g.add(mk(rbox(0.05, 0.05, 0.05, 0.01), M.body, 0, 0.0, -0.67));
      grip(0.1);
      mag = magBox(0.045, 0.14, 0.075, -0.11, -0.08);
      g.add(mk(rbox(0.05, 0.075, 0.24, 0.012), M.poly, 0, -0.012, 0.31));
      g.add(mk(rbox(0.055, 0.11, 0.05, 0.012), M.body, 0, -0.03, 0.44));
      sight = { y: asSight(g, () => holoSight(g, M, 0.084, 0.02, reticle, 1.05)), z: 0.02, eye: 0.34 };
      muzzle = muzzleAt(g, 0.0, -0.7);
      break;
    }
    case 'hx2': {
      g.add(mk(rbox(0.09, 0.12, 0.45, 0.014), M.body, 0, 0, 0));
      g.add(mk(rbox(0.07, 0.03, 0.4, 0.008), M.accent, 0, 0.074, 0));
      g.add(mk(cyl(0.03, 0.4, seg), M.body, 0, 0.005, -0.42)); // heavy barrel jacket
      for (let i = 0; i < 6; i++) g.add(mk(new THREE.TorusGeometry(0.031, 0.004, 4, seg), M.poly, 0, 0.005, -0.27 - i * 0.055));
      coils(g, M, 0.036, 0.005, -0.3, 2, 0.2, seg);
      g.add(mk(cyl(0.016, 0.14, seg), M.accent, 0, 0.005, -0.68));
      g.add(mk(rbox(0.02, 0.05, 0.12, 0.006), M.poly, 0, 0.07, -0.25)); // carry handle
      // folded bipod
      for (const s of [-1, 1]) g.add(mk(rbox(0.01, 0.01, 0.18, 0.003), M.accent, s * 0.02, -0.035, -0.5));
      grip(0.12);
      const drum = new THREE.Group(); drum.position.set(0.0, -0.12, -0.06);
      drum.add(mk(rbox(0.1, 0.12, 0.12, 0.02), M.poly));
      drum.add(mk(new THREE.BoxGeometry(0.102, 0.02, 0.02), M.glow, 0, 0.03, -0.061));
      g.add(drum); mag = drum;
      g.add(mk(rbox(0.06, 0.1, 0.24, 0.014), M.poly, 0, -0.02, 0.33));
      g.add(mk(rbox(0.065, 0.13, 0.045, 0.012), M.body, 0, -0.035, 0.46));
      sight = { y: asSight(g, () => holoSight(g, M, 0.09, 0.06, reticle)), z: 0.06, eye: 0.34 };
      hands = [new THREE.Vector3(0.03, -0.1, 0.22), new THREE.Vector3(-0.02, -0.07, -0.3)];
      muzzle = muzzleAt(g, 0.005, -0.76);
      break;
    }
    case 'p4': {
      g.add(mk(rbox(0.04, 0.045, 0.2, 0.008), M.body, 0, 0.03, -0.04)); // slide
      g.add(mk(new THREE.BoxGeometry(0.042, 0.006, 0.12), M.glow, 0, 0.024, -0.04));
      g.add(mk(rbox(0.036, 0.03, 0.17, 0.006), M.poly, 0, -0.005, -0.03)); // frame
      g.add(mk(cyl(0.008, 0.03, seg), M.accent, 0, 0.03, -0.15));
      const gr = mk(rbox(0.036, 0.12, 0.05, 0.008), M.poly, 0, -0.07, 0.04); gr.rotation.x = 0.25; g.add(gr);
      const pm = mk(rbox(0.03, 0.03, 0.04, 0.004), M.accent, 0, -0.13, 0.055); pm.rotation.x = 0.25; g.add(pm); mag = pm;
      sight = { y: asSight(g, () => ironSights(g, M, 0.0525, 0.045, -0.13)), z: 0.045, eye: 0.3 };
      hands = [new THREE.Vector3(0.0, -0.08, 0.06), new THREE.Vector3(-0.03, -0.09, 0.07)];
      muzzle = muzzleAt(g, 0.03, -0.17);
      break;
    }
    case 'knife': {
      const handle = mk(cyl(0.017, 0.11, seg), M.poly, 0, 0, 0.06); g.add(handle);
      for (let i = 0; i < 3; i++) g.add(mk(new THREE.TorusGeometry(0.018, 0.003, 4, seg), M.accent, 0, 0, 0.03 + i * 0.03));
      g.add(mk(rbox(0.03, 0.05, 0.015, 0.004), M.body, 0, 0.005, 0.0)); // guard
      const blade = mk(new THREE.BoxGeometry(0.005, 0.032, 0.17), M.accent, 0, 0.008, -0.09); g.add(blade);
      const tip = mk(new THREE.BoxGeometry(0.005, 0.032, 0.032), M.accent, 0, 0.0, -0.17); tip.rotation.x = Math.PI / 4; tip.scale.set(1, 1, 0.9); g.add(tip);
      g.add(mk(new THREE.BoxGeometry(0.006, 0.004, 0.17), M.glow, 0, -0.008, -0.09)); // energised edge
      sight = { y: 0.1, z: 0, eye: 0.3 };
      hands = [new THREE.Vector3(0, -0.01, 0.07), null];
      muzzle = muzzleAt(g, 0, -0.18);
      break;
    }
  }
  const auth = authoredWeapon(id);
  if (auth) {
    const r = fitAuthoredWeapon(g, auth.scene, auth.slot, sightParts.get(g) ?? new Set(), muzzle!);
    if (r.sightY !== undefined) sight = { ...sight, y: r.sightY };
    mag = null; // the authored model has no separate magazine to animate
  }
  return { group: g, mag, magRest: mag ? mag.position.clone() : new THREE.Vector3(), muzzle: muzzle!, sight, hands };
}
