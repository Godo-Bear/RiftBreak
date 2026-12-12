import * as THREE from 'three';
import { WEAPON_IDS, type WeaponId } from '../../shared/loadout';
import { loadModelManifest, modelFile, MODEL_BASE } from './modelSlots';

/**
 * Optional authored models for the weapons (first person, third person and menu previews).
 *
 * `public/models/manifest.json` may list a .glb per weapon id under "weapons":
 *   { "weapons": { "vk7": { "file": "rifle.glb" }, "p4": { "file": "pistol.glb", "rotY": 3.14159 } } }
 *
 * The model is turned so its longest horizontal side runs along the gun (front = -Z), scaled to the
 * length of the built-in gun, and placed over it: front ends line up and the heights are centred.
 * The built-in gun is then hidden except for its optic (holo sight / scope / iron sights), which is
 * kept by default so aiming down sights still looks through a clear sight onto the exact aim point.
 *
 * Per weapon, all optional:
 *   rotY / rotX / rotZ   radians; rotY = 3.14159 if the gun points backwards, rotZ if it lies on its side
 *   scale                multiplier on the fitted length
 *   offset               [x, y, z] metres, nudge after fitting (+y up, -z forward)
 *   keepSight            false = hide the built-in optic and use the model's own (aim line unchanged
 *                        unless sightY is given)
 *   sightY               height of the aim line in metres (weapon space, after fitting)
 *
 * Weapon skins recolour only the built-in guns; an authored model keeps its own materials.
 * Gameplay (damage, range, muzzle position for tracers) never changes.
 */
export interface WeaponSlot { file: string; rotX?: number; rotY?: number; rotZ?: number; scale?: number; offset?: [number, number, number]; keepSight?: boolean; sightY?: number }

const loaded = new Map<WeaponId, { scene: THREE.Object3D; slot: WeaponSlot }>();
let version = 0;
let started: Promise<void> | null = null;

/** Bumped every time a weapon model finishes loading, so cached guns get rebuilt. */
export const weaponModelVersion = () => version;
export const authoredWeapon = (id: WeaponId) => loaded.get(id);

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Parse and validate the manifest's "weapons" section (unknown ids and bad entries are skipped). */
export function parseWeaponSlots(raw: unknown): Map<WeaponId, WeaponSlot> {
  const out = new Map<WeaponId, WeaponSlot>();
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, e] of Object.entries(raw as Record<string, unknown>)) {
    if (!(WEAPON_IDS as string[]).includes(id) || !e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>;
    const file = modelFile(o.file);
    if (!file) { console.warn(`weapon model ${id}: bad file name`); continue; }
    const off = Array.isArray(o.offset) && o.offset.length === 3 && o.offset.every((v) => num(v) !== undefined) ? (o.offset as [number, number, number]) : undefined;
    out.set(id as WeaponId, {
      file, rotX: num(o.rotX), rotY: num(o.rotY), rotZ: num(o.rotZ), scale: num(o.scale), offset: off,
      keepSight: typeof o.keepSight === 'boolean' ? o.keepSight : undefined, sightY: num(o.sightY),
    });
  }
  return out;
}

/** Start loading every weapon model in the manifest (once). Resolves when all have loaded or failed. */
export function preloadWeaponModels(): Promise<void> {
  if (started) return started;
  started = (async () => {
    const m = await loadModelManifest();
    const slots = parseWeaponSlots(m?.weapons);
    if (!slots.size) return;
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    const files = new Map<string, Promise<THREE.Object3D | null>>();
    await Promise.all([...slots].map(async ([id, slot]) => {
      if (!files.has(slot.file)) files.set(slot.file, loader.loadAsync(`${MODEL_BASE}models/${slot.file}`).then((g) => g.scene).catch((err) => { console.warn(`weapon model ${id}: ${slot.file} failed to load`, err); return null; }));
      const scene = await files.get(slot.file)!;
      if (!scene) return;
      scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
      loaded.set(id, { scene, slot });
      version++;
    }));
  })();
  return started;
}

/**
 * Replace a built-in gun with its authored model. `g` is the built gun, `keep` the objects that must
 * stay (optic parts, muzzle). The model's front lines up with the built-in front, so the muzzle only
 * moves with `offset`. Returns the aim-line override, if any.
 */
export function fitAuthoredWeapon(g: THREE.Group, src: THREE.Object3D, slot: WeaponSlot, sightParts: Set<THREE.Object3D>, muzzle: THREE.Object3D): { sightY?: number } {
  const keepSight = slot.keepSight ?? true;
  // size of the built-in gun without its optic
  const body = new THREE.Box3();
  for (const c of g.children) if (!sightParts.has(c) && c !== muzzle) body.expandByObject(c);
  if (body.isEmpty()) body.set(new THREE.Vector3(-0.03, -0.05, -0.3), new THREE.Vector3(0.03, 0.05, 0.3));
  const bodySize = body.getSize(new THREE.Vector3()), bodyCentre = body.getCenter(new THREE.Vector3());
  // orient the model: user rotations, then lay its longest horizontal side along Z
  const oriented = new THREE.Group();
  const inner = src.clone(true);
  oriented.add(inner);
  inner.rotation.set(slot.rotX ?? 0, 0, slot.rotZ ?? 0);
  inner.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(inner);
  let size = box.getSize(new THREE.Vector3());
  const turn = size.x > size.z ? Math.PI / 2 : 0;
  oriented.rotation.y = turn + (slot.rotY ?? 0);
  oriented.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(oriented);
  size = box.getSize(new THREE.Vector3());
  if (size.z <= 0 || size.y <= 0) return {};
  const s = (bodySize.z / size.z) * (slot.scale ?? 1);
  const holder = new THREE.Group();
  holder.name = 'authored';
  holder.add(oriented);
  holder.scale.setScalar(s);
  const centre = box.getCenter(new THREE.Vector3());
  const off = slot.offset ?? [0, 0, 0];
  // front ends line up (front = min z), centred left-right, heights centred on the built-in body
  holder.position.set(-centre.x * s + off[0], bodyCentre.y - centre.y * s + off[1], body.min.z - box.min.z * s + off[2]);
  // hide the built-in gun (keep its optic unless told not to), then add the model
  for (const c of [...g.children]) {
    if (c === muzzle) continue;
    if (sightParts.has(c) && keepSight) continue;
    g.remove(c);
  }
  g.add(holder);
  muzzle.position.y += off[1]; muzzle.position.z += off[2];
  return { sightY: slot.sightY };
}
