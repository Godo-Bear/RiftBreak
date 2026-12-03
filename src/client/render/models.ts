import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * Procedurally modelled assets (created for RIFTBREAK, no external files):
 *  - armoured operator (articulated, ~3k triangles) with procedural animation
 *  - VK-7 Pulse Rifle (third-person and first-person variants)
 *  - first-person armoured arms
 * These are honest interim assets built from primitives; see docs/ASSETS.md.
 */

const TEAM_PALETTE = [
  { armor: 0x3d4e62, trim: 0x1f2833, glow: 0x2fa8ff },
  { armor: 0x5a4a3c, trim: 0x2a221c, glow: 0xff7a1a },
];

const matCache = new Map<string, THREE.Material>();
function mat(key: string, make: () => THREE.Material): THREE.Material {
  let m = matCache.get(key);
  if (!m) { m = make(); matCache.set(key, m); }
  return m;
}
export function teamMaterials(team: number) {
  const p = TEAM_PALETTE[team] ?? TEAM_PALETTE[0];
  return {
    armor: mat(`armor${team}`, () => new THREE.MeshStandardMaterial({ color: p.armor, roughness: 0.42, metalness: 0.65 })),
    trim: mat(`trim${team}`, () => new THREE.MeshStandardMaterial({ color: p.trim, roughness: 0.55, metalness: 0.7 })),
    suit: mat('suit', () => new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.9, metalness: 0.05 })),
    glow: mat(`glow${team}`, () => new THREE.MeshBasicMaterial({ color: p.glow, toneMapped: false })),
    visor: mat(`visor${team}`, () => new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: 0.08, metalness: 0.9, emissive: new THREE.Color(p.glow), emissiveIntensity: 0.55 })),
  };
}

const rbox = (w: number, h: number, d: number, r = 0.02) => new RoundedBoxGeometry(w, h, d, 2, r);
const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 3, 8);
function mesh(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, cast = true): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = cast;
  return o;
}

// ---------------------------------------------------------------- rifle
export function buildRifle(glowColor: number, firstPerson = false): THREE.Group {
  const g = new THREE.Group();
  const body = mat('gunBody', () => new THREE.MeshStandardMaterial({ color: 0x2b3036, roughness: 0.38, metalness: 0.85 }));
  const polymer = mat('gunPoly', () => new THREE.MeshStandardMaterial({ color: 0x15181b, roughness: 0.7, metalness: 0.15 }));
  const accent = mat('gunAccent', () => new THREE.MeshStandardMaterial({ color: 0x8e979f, roughness: 0.25, metalness: 0.95 }));
  const glow = new THREE.MeshBasicMaterial({ color: glowColor, toneMapped: false });
  const seg = firstPerson ? 16 : 8;
  // receiver + upper
  g.add(mesh(rbox(0.07, 0.1, 0.4, 0.012), body, 0, 0, 0));
  g.add(mesh(rbox(0.06, 0.035, 0.36, 0.008), accent, 0, 0.065, -0.01));
  // barrel shroud with vents
  g.add(mesh(rbox(0.062, 0.075, 0.3, 0.01), body, 0, 0.005, -0.34));
  for (let i = 0; i < 4; i++) g.add(mesh(new THREE.BoxGeometry(0.064, 0.012, 0.035), polymer, 0, 0.03, -0.25 - i * 0.055));
  // energy coils around the shroud
  for (let i = 0; i < 3; i++) {
    const c = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.006, 6, seg), glow);
    c.position.set(0, 0.005, -0.27 - i * 0.07);
    g.add(c);
  }
  // barrel + muzzle brake
  const barrel = mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.18, seg), accent, 0, 0.005, -0.56);
  barrel.rotation.x = Math.PI / 2; g.add(barrel);
  const brake = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.06, seg), body, 0, 0.005, -0.66);
  brake.rotation.x = Math.PI / 2; g.add(brake);
  // optic
  g.add(mesh(rbox(0.045, 0.05, 0.12, 0.01), polymer, 0, 0.105, 0.02));
  const lens = new THREE.Mesh(new THREE.TorusGeometry(0.019, 0.004, 6, seg), glow);
  lens.position.set(0, 0.11, -0.042); g.add(lens);
  // grip, magazine (separate object so reloads can animate it), stock
  const grip = mesh(rbox(0.045, 0.12, 0.05, 0.01), polymer, 0, -0.1, 0.1); grip.rotation.x = 0.3; g.add(grip);
  const mag = mesh(rbox(0.045, 0.15, 0.075, 0.008), polymer, 0, -0.11, -0.08); mag.rotation.x = -0.15; mag.name = 'mag';
  const magGlow = mesh(new THREE.BoxGeometry(0.047, 0.02, 0.02), glow, 0, -0.04, 0.0); mag.add(magGlow);
  g.add(mag);
  g.add(mesh(rbox(0.05, 0.07, 0.22, 0.012), polymer, 0, -0.01, 0.3));
  g.add(mesh(rbox(0.055, 0.1, 0.05, 0.012), body, 0, -0.025, 0.42));
  const muzzle = new THREE.Object3D(); muzzle.name = 'muzzle'; muzzle.position.set(0, 0.005, -0.7); g.add(muzzle);
  return g;
}

// ---------------------------------------------------------------- operator
export interface CharacterRig {
  root: THREE.Group;
  hips: THREE.Object3D; spine: THREE.Object3D; head: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; kneeL: THREE.Object3D; kneeR: THREE.Object3D;
  armPivot: THREE.Object3D;
  rifle: THREE.Group;
  phase: number;
  deathT: number;
  glowMats: THREE.Material[];
}

export function buildOperator(team: number): CharacterRig {
  const m = teamMaterials(team);
  const root = new THREE.Group();
  const hips = new THREE.Object3D(); hips.position.y = 0.95; root.add(hips);
  hips.add(mesh(rbox(0.34, 0.17, 0.24, 0.04), m.armor, 0, 0, 0));
  hips.add(mesh(rbox(0.38, 0.05, 0.26, 0.02), m.trim, 0, 0.08, 0));

  const leg = (side: number) => {
    const pivot = new THREE.Object3D(); pivot.position.set(side * 0.11, -0.04, 0); hips.add(pivot);
    pivot.add(mesh(cap(0.085, 0.26), m.suit, 0, -0.21, 0));
    pivot.add(mesh(rbox(0.14, 0.22, 0.12, 0.03), m.armor, side * 0.01, -0.18, -0.03));
    const knee = new THREE.Object3D(); knee.position.y = -0.43; pivot.add(knee);
    knee.add(mesh(rbox(0.11, 0.09, 0.1, 0.03), m.trim, 0, 0, -0.06));
    knee.add(mesh(cap(0.072, 0.28), m.suit, 0, -0.2, 0));
    knee.add(mesh(rbox(0.11, 0.24, 0.07, 0.025), m.armor, 0, -0.2, -0.055));
    knee.add(mesh(rbox(0.12, 0.1, 0.27, 0.03), m.trim, 0, -0.43, -0.04));
    return { pivot, knee };
  };
  const L = leg(-1), R = leg(1);

  const spine = new THREE.Object3D(); spine.position.y = 0.08; hips.add(spine);
  spine.add(mesh(rbox(0.32, 0.2, 0.22, 0.04), m.suit, 0, 0.08, 0));
  spine.add(mesh(rbox(0.46, 0.34, 0.27, 0.05), m.armor, 0, 0.33, -0.01));          // chest plate
  spine.add(mesh(rbox(0.3, 0.12, 0.05, 0.02), m.trim, 0, 0.36, -0.15));           // chest insert
  spine.add(mesh(rbox(0.06, 0.06, 0.02, 0.01), m.glow, 0.1, 0.38, -0.175, false)); // status light
  spine.add(mesh(rbox(0.34, 0.4, 0.15, 0.04), m.trim, 0, 0.32, 0.2));             // backpack
  spine.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 10), m.glow, 0, 0.32, 0.285, false)); // power cell
  for (const s of [-1, 1]) {
    const pad = mesh(rbox(0.16, 0.1, 0.22, 0.04), m.armor, s * 0.29, 0.5, 0);
    pad.rotation.z = s * -0.35; spine.add(pad);
  }
  spine.add(mesh(rbox(0.2, 0.06, 0.18, 0.02), m.trim, 0, 0.52, 0));                // collar

  const head = new THREE.Object3D(); head.position.y = 0.62; spine.add(head);
  const helm = mesh(new THREE.SphereGeometry(0.135, 14, 10), m.armor, 0, 0.07, 0); helm.scale.set(1, 1.08, 1.12); head.add(helm);
  head.add(mesh(rbox(0.24, 0.075, 0.09, 0.03), m.visor, 0, 0.065, -0.1));
  head.add(mesh(rbox(0.2, 0.08, 0.12, 0.03), m.trim, 0, -0.02, -0.05));
  head.add(mesh(new THREE.BoxGeometry(0.02, 0.1, 0.02), m.trim, 0.1, 0.2, 0.04));
  head.add(mesh(new THREE.BoxGeometry(0.21, 0.02, 0.01), m.glow, 0, 0.065, -0.147, false));

  // arms are posed to hold the rifle; the whole assembly pitches with aim
  const armPivot = new THREE.Object3D(); armPivot.position.y = 0.45; spine.add(armPivot);
  const arm = (side: number, reach: number, inward: number) => {
    const sh = new THREE.Object3D(); sh.position.set(side * 0.27, 0, 0); armPivot.add(sh);
    sh.rotation.x = -1.15 + reach; sh.rotation.z = side * inward;
    sh.add(mesh(cap(0.065, 0.2), m.suit, 0, -0.15, 0));
    sh.add(mesh(rbox(0.12, 0.16, 0.12, 0.03), m.armor, 0, -0.12, 0));
    const el = new THREE.Object3D(); el.position.y = -0.3; sh.add(el);
    el.rotation.x = -0.6;
    el.add(mesh(cap(0.058, 0.2), m.suit, 0, -0.13, 0));
    el.add(mesh(rbox(0.11, 0.17, 0.1, 0.03), m.armor, 0, -0.12, -0.01));
    el.add(mesh(rbox(0.09, 0.09, 0.11, 0.02), m.trim, 0, -0.29, 0));
  };
  arm(1, 0.05, 0.25); arm(-1, 0.35, 0.55);
  const rifle = buildRifle(TEAM_PALETTE[team]?.glow ?? 0x7fe3ff);
  rifle.position.set(0.08, -0.05, -0.38);
  armPivot.add(rifle);

  root.traverse((o) => { (o as THREE.Mesh).receiveShadow = false; });
  return { root, hips, spine, head, legL: L.pivot, legR: R.pivot, kneeL: L.knee, kneeR: R.knee, armPivot, rifle, phase: 0, deathT: 0, glowMats: [m.glow] };
}

/** Procedural animation: walk cycle, aim pitch, sprint lean, death collapse. */
export function animateOperator(r: CharacterRig, dt: number, speed: number, pitch: number, sprinting: boolean, grounded: boolean, alive: boolean) {
  if (!alive) {
    r.deathT = Math.min(1, r.deathT + dt * 2.2);
    const e = 1 - (1 - r.deathT) ** 3;
    r.hips.rotation.x = e * 1.35; r.hips.position.y = 0.95 - e * 0.72;
    r.legL.rotation.x = -e * 0.8; r.legR.rotation.x = -e * 0.4;
    return;
  }
  r.deathT = 0;
  r.hips.rotation.x = 0;
  const s = Math.min(1.4, speed / 6);
  r.phase += dt * (speed * 1.55 + 0.01);
  const sw = Math.sin(r.phase) * 0.75 * s;
  r.legL.rotation.x = grounded ? sw : -0.5;
  r.legR.rotation.x = grounded ? -sw : 0.3;
  r.kneeL.rotation.x = grounded ? Math.max(0, -Math.sin(r.phase + 0.6)) * 1.0 * s : 0.9;
  r.kneeR.rotation.x = grounded ? Math.max(0, Math.sin(r.phase + 0.6)) * 1.0 * s : 0.4;
  r.hips.position.y = 0.95 + Math.abs(Math.cos(r.phase)) * 0.04 * s - (grounded ? 0 : 0.05);
  const lean = sprinting ? 0.28 : 0.06 * s;
  r.spine.rotation.x = -lean;
  r.spine.rotation.y = Math.sin(r.phase) * 0.08 * s;
  r.armPivot.rotation.x = sprinting ? -0.55 : pitch * 0.85;
  r.head.rotation.x = sprinting ? 0.2 : pitch * 0.35;
}

// ---------------------------------------------------------------- first-person view model
export interface ViewModel {
  root: THREE.Group;
  rifle: THREE.Group;
  mag: THREE.Object3D;
  muzzle: THREE.Object3D;
  flash: THREE.Sprite;
  flashLight: THREE.PointLight | null;
}

export function buildViewModel(team: number, glowTex: THREE.Texture, withLight: boolean): ViewModel {
  const m = teamMaterials(team);
  const root = new THREE.Group();
  const rifle = buildRifle(TEAM_PALETTE[team]?.glow ?? 0x7fe3ff, true);
  root.add(rifle);
  // forearms + gloves
  const arm = (x: number, z: number, rx: number, ry: number) => {
    const a = new THREE.Group();
    a.add(mesh(cap(0.05, 0.28), m.suit, 0, 0, 0, false));
    a.add(mesh(rbox(0.11, 0.22, 0.11, 0.03), m.armor, 0, 0.02, 0, false));
    a.add(mesh(rbox(0.1, 0.09, 0.12, 0.025), m.trim, 0, -0.2, 0.0, false));
    a.position.set(x, -0.09, z); a.rotation.set(rx, ry, 0);
    rifle.add(a);
  };
  arm(0.03, 0.2, 1.35, 0.15);   // trigger hand
  arm(-0.02, -0.25, 1.5, -0.3); // support hand under the shroud
  const mag = rifle.getObjectByName('mag')!;
  const muzzle = rifle.getObjectByName('muzzle')!;
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
  flash.scale.set(0.35, 0.35, 0.35);
  muzzle.add(flash);
  let flashLight: THREE.PointLight | null = null;
  if (withLight) { flashLight = new THREE.PointLight(0xffc080, 0, 6, 2); muzzle.add(flashLight); }
  return { root, rifle, mag, muzzle, flash, flashLight };
}
