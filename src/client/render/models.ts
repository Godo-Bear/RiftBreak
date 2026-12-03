import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ARMORS } from '../../shared/cosmetics';
import type { WeaponId } from '../../shared/loadout';
import { buildWeapon, type WeaponModel } from './weapons';

/**
 * Procedurally modelled assets (created for RIFTBREAK, no external files):
 *  - armoured operator (articulated, ~3k triangles) with procedural animation
 *  - seven guns and a combat knife (see weapons.ts), third- and first-person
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
export const teamGlow = (team: number) => (TEAM_PALETTE[team] ?? TEAM_PALETTE[0]).glow;

/** Armour cosmetics recolour plates and trim; suit lights and visor always keep the team colour. */
export function teamMaterials(team: number, armorIdx = 0) {
  const p = TEAM_PALETTE[team] ?? TEAM_PALETTE[0];
  const a = ARMORS[armorIdx] ?? ARMORS[0];
  const armorCol = a.armor >= 0 ? a.armor : p.armor, trimCol = a.trim >= 0 ? a.trim : p.trim;
  const metal = a.id === 'chrome' ? 0.95 : 0.65;
  return {
    armor: mat(`armor${team}:${a.id}`, () => new THREE.MeshStandardMaterial({ color: armorCol, roughness: a.id === 'chrome' ? 0.2 : 0.42, metalness: metal })),
    trim: mat(`trim${team}:${a.id}`, () => new THREE.MeshStandardMaterial({ color: trimCol, roughness: 0.55, metalness: 0.7 })),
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

// ---------------------------------------------------------------- operator
export interface CharacterRig {
  root: THREE.Group;
  hips: THREE.Object3D; spine: THREE.Object3D; head: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; kneeL: THREE.Object3D; kneeR: THREE.Object3D;
  armPivot: THREE.Object3D;
  rifle: THREE.Group;
  /** weapon:skin currently held (rebuilt when it changes). */
  weaponKey: string;
  team: number;
  phase: number;
  deathT: number;
  glowMats: THREE.Material[];
}

export function buildOperator(team: number, armor = 0): CharacterRig {
  const m = teamMaterials(team, armor);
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
  const rifle = new THREE.Group();
  rifle.position.set(0.08, -0.05, -0.38);
  armPivot.add(rifle);

  root.traverse((o) => { (o as THREE.Mesh).receiveShadow = false; });
  const rig: CharacterRig = { root, hips, spine, head, legL: L.pivot, legR: R.pivot, kneeL: L.knee, kneeR: R.knee, armPivot, rifle, weaponKey: '', team, phase: 0, deathT: 0, glowMats: [m.glow] };
  setRigWeapon(rig, 'vk7', 0);
  return rig;
}

/** Swap the gun an operator is holding (third person). */
/** Third-person weapon models, built once per weapon / skin / team and shared (cloned) by every rig. */
const rigWeapons = new Map<string, THREE.Group>();
export function setRigWeapon(rig: CharacterRig, id: WeaponId, skin: number) {
  const key = `${id}:${skin}`;
  if (rig.weaponKey === key) return;
  rig.weaponKey = key;
  rig.rifle.clear();
  const ck = `${key}:${rig.team}`;
  let proto = rigWeapons.get(ck);
  if (!proto) {
    proto = buildWeapon(id, { teamGlow: teamGlow(rig.team), skin }).group;
    if (id === 'knife') { proto.position.set(0.02, -0.03, 0.2); proto.rotation.x = -0.4; }
    if (id === 'p4') proto.position.set(-0.04, 0.02, 0.12);
    rigWeapons.set(ck, proto);
  }
  // clone() shares geometry and materials: no new GPU buffers or shaders per swap
  rig.rifle.add(proto.clone());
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
  /** Weapon + hands; animated relative to root. */
  rifle: THREE.Group;
  weapon: WeaponModel;
  id: WeaponId;
  mag: THREE.Object3D | null;
  muzzle: THREE.Object3D;
  flash: THREE.Sprite;
  flashLight: THREE.PointLight | null;
}

export interface ViewModelOpts { team: number; weapon: WeaponId; skin: number; armor: number; reticle: number }

export function buildViewModel(o: ViewModelOpts, glowTex: THREE.Texture, withLight: boolean): ViewModel {
  const m = teamMaterials(o.team, o.armor);
  const root = new THREE.Group();
  const rifle = new THREE.Group();
  root.add(rifle);
  const weapon = buildWeapon(o.weapon, { teamGlow: teamGlow(o.team), skin: o.skin, reticle: o.reticle, firstPerson: true });
  rifle.add(weapon.group);
  // forearms + gloves, placed at the weapon's grip points
  const arm = (p: THREE.Vector3, rx: number, ry: number) => {
    const a = new THREE.Group();
    a.add(mesh(cap(0.05, 0.28), m.suit, 0, 0, 0, false));
    a.add(mesh(rbox(0.11, 0.22, 0.11, 0.03), m.armor, 0, 0.02, 0, false));
    a.add(mesh(rbox(0.1, 0.09, 0.12, 0.025), m.trim, 0, -0.2, 0.0, false));
    a.position.copy(p); a.rotation.set(rx, ry, 0);
    rifle.add(a);
  };
  const [trig, sup] = weapon.hands;
  arm(trig, o.weapon === 'knife' ? 1.2 : 1.35, 0.15);
  if (sup) arm(sup, o.weapon === 'p4' ? 1.2 : 1.5, o.weapon === 'p4' ? -0.15 : -0.3);
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
  flash.scale.setScalar(o.weapon === 'bv12' || o.weapon === 'hx2' ? 0.45 : o.weapon === 'p4' || o.weapon === 'rk9' ? 0.25 : 0.35);
  weapon.muzzle.add(flash);
  if (o.weapon === 'knife') flash.visible = false;
  let flashLight: THREE.PointLight | null = null;
  // the knife gets an (unused) light too: swapping weapons must never change the light count,
  // because that recompiles every viewmodel shader
  if (withLight) { flashLight = new THREE.PointLight(0xffc080, 0, 6, 2); weapon.muzzle.add(flashLight); }
  return { root, rifle, weapon, id: o.weapon, mag: weapon.mag, muzzle: weapon.muzzle, flash, flashLight };
}
