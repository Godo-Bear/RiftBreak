import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ARMORS, decodeLook, DEFAULT_LOOK, encodeLook, LOOK_OPTIONS, type Look } from '../../shared/cosmetics';
import type { WeaponId } from '../../shared/loadout';
import { buildWeapon, type WeaponModel } from './weapons';
import { weaponModelVersion } from './weaponSlots';

/**
 * Procedurally modelled assets (created for RIFTBREAK, no external files):
 *  - operator: a person with a customisable look (skin tone, hair, clothes, headgear, face gear),
 *    articulated, with procedural animation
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

/** Materials for an operator's look (cached by colour). */
function lookMaterials(look: Look) {
  const col = (k: keyof Look) => LOOK_OPTIONS[k][look[k]]?.color ?? 0x808080;
  const cloth = (c: number, rough = 0.95) => mat(`cloth${c}:${rough}`, () => new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: 0 }));
  return {
    skin: mat(`skin${look.skinTone}`, () => new THREE.MeshStandardMaterial({ color: col('skinTone'), roughness: 0.62, metalness: 0 })),
    hair: mat(`hair${look.hairColor}`, () => new THREE.MeshStandardMaterial({ color: col('hairColor'), roughness: 0.75, metalness: 0.05 })),
    top: cloth(col('topColor')),
    topDark: cloth(new THREE.Color(col('topColor')).multiplyScalar(0.6).getHex()),
    pants: cloth(col('pants')),
    boots: mat('boots', () => new THREE.MeshStandardMaterial({ color: 0x2a221c, roughness: 0.7, metalness: 0.1 })),
    gloves: mat('gloves', () => new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.8, metalness: 0 })),
    white: cloth(0xd8d8d0),
    dark: mat('lens', () => new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.1, metalness: 0.8 })),
    eye: mat('eye', () => new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3 })),
  };
}

const sph = (r: number, w = 14, h = 10) => new THREE.SphereGeometry(r, w, h);
const cyl = (r0: number, r1: number, h: number, seg = 12) => new THREE.CylinderGeometry(r0, r1, h, seg);

/**
 * A person, built from primitives: skin tone, hair, clothes, headgear and face gear come from the
 * player's look; the armour set recolours the vest / plates; the team colour is always on the armband,
 * shoulder patch and helmet light so friend and foe stay readable.
 */
export function buildOperator(team: number, armor = 0, lookCode?: number): CharacterRig {
  const look = decodeLook(lookCode ?? encodeLook(DEFAULT_LOOK));
  const m = teamMaterials(team, armor), c = lookMaterials(look);
  const slim = look.build === 1, W = slim ? 0.9 : 1;
  const topName = LOOK_OPTIONS.top[look.top].name, hat = LOOK_OPTIONS.headgear[look.headgear].name, face = LOOK_OPTIONS.face[look.face].name;
  const shortSleeves = topName === 'T-Shirt + Vest' || topName === 'Plate Carrier';
  const vest = topName === 'T-Shirt + Vest' || topName === 'Plate Carrier';
  const root = new THREE.Group();
  const hips = new THREE.Object3D(); hips.position.y = 0.95; root.add(hips);
  hips.add(mesh(rbox(0.33 * W, 0.18, 0.22, 0.05), c.pants, 0, 0, 0));
  hips.add(mesh(rbox(0.35 * W, 0.05, 0.24, 0.02), c.boots, 0, 0.07, 0));            // belt
  hips.add(mesh(rbox(0.06, 0.04, 0.02, 0.005), m.trim, 0, 0.07, -0.122));           // buckle

  const leg = (side: number) => {
    const pivot = new THREE.Object3D(); pivot.position.set(side * 0.095 * W, -0.04, 0); hips.add(pivot);
    pivot.add(mesh(cap(0.08 * W, 0.28), c.pants, 0, -0.21, 0));
    const knee = new THREE.Object3D(); knee.position.y = -0.43; pivot.add(knee);
    if (vest) knee.add(mesh(rbox(0.1, 0.1, 0.06, 0.025), m.armor, 0, 0, -0.065)); // knee pad
    knee.add(mesh(cap(0.066 * W, 0.28), c.pants, 0, -0.2, 0));
    knee.add(mesh(rbox(0.11, 0.12, 0.13, 0.035), c.boots, 0, -0.4, 0));              // boot shaft
    knee.add(mesh(rbox(0.11, 0.07, 0.25, 0.03), c.boots, 0, -0.44, -0.05));          // boot foot
    return { pivot, knee };
  };
  const L = leg(-1), R = leg(1);

  const spine = new THREE.Object3D(); spine.position.y = 0.08; hips.add(spine);
  const chestW = 0.4 * W, puffer = topName === 'Puffer Coat';
  // torso garment
  spine.add(mesh(rbox(chestW * 0.86, 0.22, 0.2, 0.06), c.top, 0, 0.1, 0));            // waist
  spine.add(mesh(rbox(chestW * (puffer ? 1.08 : 1), 0.34, puffer ? 0.27 : 0.23, puffer ? 0.1 : 0.07), c.top, 0, 0.33, 0)); // chest
  if (puffer) for (const y of [0.18, 0.3, 0.42]) spine.add(mesh(rbox(chestW * 1.1, 0.03, 0.28, 0.015), c.topDark, 0, y, 0));
  if (topName === 'Field Jacket' || topName === 'Long Coat' || topName === 'Flannel Shirt') {
    spine.add(mesh(rbox(0.014, 0.4, 0.01, 0.004), c.topDark, 0, 0.25, -0.118));         // zip / placket
    spine.add(mesh(rbox(chestW * 0.62, 0.07, 0.22, 0.03), c.topDark, 0, 0.5, 0.0));   // collar
    for (const sx of [-1, 1]) spine.add(mesh(rbox(0.09, 0.07, 0.02, 0.01), c.topDark, sx * 0.1, 0.36, -0.12)); // chest pockets
  }
  if (topName === 'Flannel Shirt') for (const y of [0.2, 0.3, 0.4]) spine.add(mesh(rbox(chestW * 1.01, 0.018, 0.235, 0.005), c.topDark, 0, y, 0));
  if (topName === 'Hoodie') {
    spine.add(mesh(rbox(0.2, 0.1, 0.03, 0.02), c.topDark, 0, 0.17, -0.11));            // front pocket
    if (hat !== 'Hood') { const hood = mesh(sph(0.13, 12, 8), c.top, 0, 0.5, 0.1); hood.scale.set(1.1, 0.6, 0.8); spine.add(hood); }
    for (const sx of [-0.04, 0.04]) spine.add(mesh(cyl(0.006, 0.006, 0.14, 4), c.white, sx, 0.42, -0.12, false));
  }
  if (topName === 'Tracksuit') for (const sx of [-1, 1]) spine.add(mesh(rbox(0.012, 0.36, 0.24, 0.004), c.white, sx * chestW * 0.5, 0.3, 0));
  if (topName === 'Long Coat') { // coat tails hang from the hips, over the thighs
    hips.add(mesh(rbox(0.38 * W, 0.42, 0.25, 0.04), c.top, 0, -0.22, 0.01));
    hips.add(mesh(rbox(0.012, 0.42, 0.01, 0.004), c.topDark, 0, -0.22, -0.12));
  }
  if (vest) { // armour cosmetics recolour the plates
    const big = topName === 'Plate Carrier';
    spine.add(mesh(rbox(chestW * 0.92, big ? 0.3 : 0.26, 0.05, 0.02), m.armor, 0, 0.32, -0.12));
    spine.add(mesh(rbox(chestW * 0.92, big ? 0.3 : 0.26, 0.05, 0.02), m.armor, 0, 0.32, 0.12));
    if (big) for (const x of [-0.12, 0, 0.12]) spine.add(mesh(rbox(0.08, 0.1, 0.05, 0.015), m.trim, x * W, 0.2, -0.155)); // pouches
    for (const sx of [-1, 1]) spine.add(mesh(rbox(0.05, 0.03, 0.26, 0.01), m.trim, sx * 0.1, 0.47, 0)); // straps
  } else {
    spine.add(mesh(rbox(0.28 * W, 0.34, 0.12, 0.04), m.trim, 0, 0.3, 0.17));         // small backpack
  }
  spine.add(mesh(rbox(0.07, 0.07, 0.012, 0.01), m.glow, -chestW * 0.3, 0.42, vest ? -0.15 : -0.12, false)); // team patch on the chest

  // neck and head
  spine.add(mesh(cyl(0.05, 0.055, 0.1, 10), c.skin, 0, 0.53, 0));
  const head = new THREE.Object3D(); head.position.y = 0.62; spine.add(head);
  const skull = mesh(sph(0.112, 16, 12), c.skin, 0, 0.06, 0); skull.scale.set(slim ? 0.92 : 1, 1.12, 1.05); head.add(skull);
  head.add(mesh(rbox(0.12 * (slim ? 0.85 : 1), 0.06, 0.08, 0.03), c.skin, 0, -0.03, -0.045)); // jaw
  const nose = mesh(rbox(0.026, 0.045, 0.03, 0.01), c.skin, 0, 0.04, -0.118); head.add(nose);
  for (const sx of [-1, 1]) {
    head.add(mesh(sph(0.012, 8, 6), c.eye, sx * 0.04, 0.07, -0.1, false));
    head.add(mesh(rbox(0.04, 0.01, 0.012, 0.004), c.hair, sx * 0.04, 0.095, -0.103, false)); // brows
    const ear = mesh(sph(0.025, 8, 6), c.skin, sx * 0.112, 0.05, 0); ear.scale.set(0.45, 1, 0.8); head.add(ear);
  }
  // hair (headgear that covers the top hides the crown, but long hair still shows below it)
  const covered = hat === 'Helmet' || hat === 'Beanie' || hat === 'Hood';
  const capped = hat === 'Cap' || hat === 'Backwards Cap';
  const hairName = LOOK_OPTIONS.hair[look.hair].name;
  const crown = (scaleY: number, extra = 0) => { const h = mesh(sph(0.118 + extra, 16, 10), c.hair, 0, 0.085, 0.006); h.scale.set(slim ? 0.97 : 1.03, scaleY, 1.1); head.add(h); };
  if (!covered && !capped) {
    if (hairName === 'Buzz Cut') crown(0.85);
    if (hairName === 'Short' || hairName === 'Ponytail' || hairName === 'Bun' || hairName === 'Long') crown(0.98, 0.006);
    if (hairName === 'Swept') { crown(0.98, 0.008); const q = mesh(rbox(0.16, 0.05, 0.12, 0.025), c.hair, 0, 0.17, -0.05); q.rotation.x = 0.3; head.add(q); }
    if (hairName === 'Curly') { crown(1.0, 0.01); for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; head.add(mesh(sph(0.045, 8, 6), c.hair, Math.cos(a) * 0.09, 0.15 + Math.sin(i * 2.3) * 0.02, Math.sin(a) * 0.09)); } }
  } else if (capped && hairName !== 'Shaved') crown(0.9, 0.004);
  if (hairName === 'Ponytail') { const t = mesh(cap(0.035, 0.16), c.hair, 0, 0.0, 0.14); t.rotation.x = -0.35; head.add(t); }
  if (hairName === 'Bun' && !covered) head.add(mesh(sph(0.055, 10, 8), c.hair, 0, 0.17, 0.08));
  if (hairName === 'Long') { head.add(mesh(rbox(0.22, 0.26, 0.06, 0.03), c.hair, 0, -0.05, 0.085)); for (const sx of [-1, 1]) head.add(mesh(rbox(0.035, 0.18, 0.1, 0.015), c.hair, sx * 0.11, 0.0, 0.01)); }
  // headgear
  if (hat === 'Helmet') {
    const hm = mesh(sph(0.135, 16, 10), m.armor, 0, 0.09, 0.005); hm.scale.set(1.02, 0.9, 1.08); head.add(hm);
    head.add(mesh(rbox(0.25, 0.03, 0.27, 0.012), m.trim, 0, 0.055, 0.0));
    head.add(mesh(rbox(0.03, 0.03, 0.02, 0.006), m.glow, 0, 0.14, -0.14, false));
  }
  if (hat === 'Beanie') { const bn = mesh(sph(0.125, 14, 10), c.topDark, 0, 0.1, 0.005); bn.scale.set(1.0, 0.95, 1.08); head.add(bn); head.add(mesh(cyl(0.122, 0.124, 0.04, 16), c.topDark, 0, 0.06, 0.005)); }
  if (capped) {
    const back = hat === 'Backwards Cap' ? -1 : 1;
    const cp = mesh(sph(0.122, 14, 8), c.topDark, 0, 0.1, 0.005); cp.scale.set(1.0, 0.75, 1.05); head.add(cp);
    const brim = mesh(rbox(0.16, 0.012, 0.1, 0.005), c.topDark, 0, 0.115, -0.15 * back); brim.rotation.x = -0.12 * back; head.add(brim);
  }
  if (hat === 'Headphones') { const band = mesh(new THREE.TorusGeometry(0.125, 0.012, 6, 16, Math.PI), c.dark, 0, 0.06, 0); band.rotation.z = 0; head.add(band); for (const sx of [-1, 1]) { const cup = mesh(cyl(0.04, 0.04, 0.035, 12), c.dark, sx * 0.12, 0.05, 0); cup.rotation.z = Math.PI / 2; head.add(cup); } }
  if (hat === 'Bandana') { head.add(mesh(cyl(0.118, 0.12, 0.04, 16), m.trim, 0, 0.12, 0.005)); head.add(mesh(rbox(0.05, 0.08, 0.02, 0.01), m.trim, 0, 0.09, 0.125)); }
  if (hat === 'Hood') { const hd = mesh(sph(0.15, 14, 10), c.top, 0, 0.07, 0.02); hd.scale.set(1.0, 1.05, 1.1); head.add(hd); head.add(mesh(new THREE.TorusGeometry(0.11, 0.02, 6, 16), c.topDark, 0, 0.06, -0.12)); }
  // face gear
  if (face === 'Sunglasses') { head.add(mesh(rbox(0.17, 0.035, 0.02, 0.01), c.dark, 0, 0.07, -0.112, false)); }
  if (face === 'Face Mask') { const fm = mesh(sph(0.105, 12, 8), c.topDark, 0, -0.005, -0.03); fm.scale.set(1.04, 0.62, 0.95); head.add(fm); }
  if (face === 'Goggles') { for (const sx of [-1, 1]) { const lens = mesh(cyl(0.032, 0.032, 0.03, 12), c.dark, sx * 0.045, 0.075, -0.112, false); lens.rotation.x = Math.PI / 2; head.add(lens); } head.add(mesh(cyl(0.121, 0.121, 0.025, 16), m.trim, 0, 0.075, 0.0)); }

  // arms are posed to hold the weapon; the whole assembly pitches with aim
  const armPivot = new THREE.Object3D(); armPivot.position.y = 0.45; spine.add(armPivot);
  const arm = (side: number, reach: number, inward: number) => {
    const sh = new THREE.Object3D(); sh.position.set(side * (chestW / 2 + 0.06), 0, 0); armPivot.add(sh);
    // upper arm swings forward (+x rotation takes the hanging arm toward -z, the facing direction) and in toward the gun
    sh.rotation.set(reach, 0, -side * inward, 'ZXY');
    sh.add(mesh(cap(0.058 * W * (puffer ? 1.25 : 1), 0.2), shortSleeves ? c.skin : c.top, 0, -0.15, 0));
    if (shortSleeves) sh.add(mesh(cap(0.065 * W, 0.06), c.top, 0, -0.06, 0));
    if (side < 0) sh.add(mesh(cyl(0.07 * W, 0.07 * W, 0.06, 12), m.glow, 0, -0.12, 0, false)); // team armband
    const el = new THREE.Object3D(); el.position.y = -0.3; sh.add(el);
    el.rotation.x = 0.75;
    el.add(mesh(cap(0.05 * W, 0.2), shortSleeves ? c.skin : c.top, 0, -0.13, 0));
    if (topName === 'Tracksuit') el.add(mesh(rbox(0.012, 0.2, 0.11, 0.004), c.white, side * 0.05, -0.13, 0));
    el.add(mesh(rbox(0.08, 0.1, 0.1, 0.03), c.gloves, 0, -0.29, 0));
  };
  arm(1, 0.85, 0.3); arm(-1, 1.15, 0.75);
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
  // the model version changes when an authored weapon model finishes loading
  const key = `${id}:${skin}:${weaponModelVersion()}`;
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
export function animateOperator(r: CharacterRig, dt: number, speed: number, pitch: number, sprinting: boolean, grounded: boolean, alive: boolean, crouch = 0) {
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
  // crouch: thighs forward, knees bent, hips down ~0.4 m, a little forward lean; smaller steps
  const c = grounded ? crouch : 0;
  const sw = Math.sin(r.phase) * 0.75 * s * (1 - 0.5 * c);
  r.legL.rotation.x = grounded ? sw - 1.2 * c : -0.5;
  r.legR.rotation.x = grounded ? -sw - 1.2 * c : 0.3;
  r.kneeL.rotation.x = grounded ? Math.max(0, -Math.sin(r.phase + 0.6)) * 1.0 * s * (1 - c) + 1.9 * c : 0.9;
  r.kneeR.rotation.x = grounded ? Math.max(0, Math.sin(r.phase + 0.6)) * 1.0 * s * (1 - c) + 1.9 * c : 0.4;
  r.hips.position.y = 0.95 + Math.abs(Math.cos(r.phase)) * 0.04 * s * (1 - c) - (grounded ? 0 : 0.05) - 0.39 * c;
  const lean = sprinting ? 0.28 : 0.06 * s + 0.2 * c;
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

export interface ViewModelOpts { team: number; weapon: WeaponId; skin: number; armor: number; reticle: number; look?: number }

export function buildViewModel(o: ViewModelOpts, glowTex: THREE.Texture, withLight: boolean): ViewModel {
  const m = teamMaterials(o.team, o.armor);
  const root = new THREE.Group();
  const rifle = new THREE.Group();
  root.add(rifle);
  const weapon = buildWeapon(o.weapon, { teamGlow: teamGlow(o.team), skin: o.skin, reticle: o.reticle, firstPerson: true });
  rifle.add(weapon.group);
  // forearms + gloves, placed at the weapon's grip points
  const lk = decodeLook(o.look ?? encodeLook(DEFAULT_LOOK)), lm = lookMaterials(lk);
  const bare = LOOK_OPTIONS.top[lk.top].name === 'T-Shirt + Vest' || LOOK_OPTIONS.top[lk.top].name === 'Plate Carrier';
  const arm = (p: THREE.Vector3, rx: number, ry: number) => {
    const a = new THREE.Group();
    a.add(mesh(cap(0.05, 0.28), bare ? lm.skin : lm.top, 0, 0, 0, false));             // sleeve (or bare forearm)
    a.add(mesh(cap(0.056, 0.1), bare ? lm.skin : lm.topDark, 0, 0.13, 0, false));
    a.add(mesh(rbox(0.1, 0.1, 0.12, 0.03), lm.gloves, 0, -0.2, 0.0, false));          // glove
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
