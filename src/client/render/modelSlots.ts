import * as THREE from 'three';

/**
 * Optional authored 3D models for outdoor props.
 *
 * Every prop kind on the outdoor maps (car, bus, tree, bench, ...) is drawn procedurally. If a file
 * `public/models/manifest.json` lists a .glb for a kind, that model is loaded and placed on every
 * collision box of that kind instead (fitted to the box, standing on its floor, long side along the
 * box's long side), and the procedural stand-in for that kind is hidden. No manifest = no requests
 * beyond the manifest itself, and nothing changes. Collision always comes from the map data.
 *
 * manifest.json:
 *   { "slots": { "car": { "file": "car.glb" }, "tree": { "file": "oak.glb", "height": 7 }, ... } }
 * Optional per slot: "height" (metres, overrides fitting to the box height), "rotY" (radians, if the
 * model faces the wrong way), "scale" (multiplier after fitting).
 */
export interface SlotPlacement { cx: number; y0: number; cz: number; len: number; wid: number; h: number; rot: number; cxs: number; czs: number }
interface SlotEntry { file: string; height?: number; rotY?: number; scale?: number }

/** Visual heights for kinds whose collision box is only the trunk / pole. */
const DEFAULT_HEIGHT: Record<string, number> = { tree: 6.5 };

/** Served from the site root (vite publicDir). */
const BASE = '/';

export interface ModelManifest { slots?: Record<string, SlotEntry>; weapons?: Record<string, unknown> }
let manifest: Promise<ModelManifest | null> | null = null;
/** The whole manifest (map prop `slots` and `weapons`), fetched once; null if there is none. */
export function loadModelManifest() {
  if (!manifest) {
    manifest = fetch(`${BASE}models/manifest.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: ModelManifest | null) => (j && typeof j === 'object' ? j : null))
      .catch(() => null);
  }
  return manifest;
}
async function loadManifest() {
  const j = await loadModelManifest();
  return j && typeof j.slots === 'object' && j.slots ? j.slots : null;
}

/** A safe file name inside public/models/, or null. */
export function modelFile(f: unknown): string | null {
  if (typeof f !== 'string') return null;
  const file = f.replace(/^\/+/, '');
  return /^[\w./-]+\.(glb|gltf)$/i.test(file) && !file.includes('..') ? file : null;
}
export const MODEL_BASE = BASE;

const cache = new Map<string, Promise<THREE.Object3D | null>>();

export async function applyModelSlots(placements: Map<string, SlotPlacement[]>, groups: Map<string, THREE.Group>, root: THREE.Group, shadows: boolean) {
  const slots = await loadManifest();
  if (!slots) return;
  const wanted = [...placements.keys()].filter((k) => slots[k]?.file);
  if (!wanted.length) return;
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  for (const kind of wanted) {
    const e = slots[kind];
    const file = modelFile(e.file);
    if (!file) { console.warn(`model slot ${kind}: bad file name`); continue; }
    if (!cache.has(file)) cache.set(file, loader.loadAsync(`${BASE}models/${file}`).then((g) => g.scene).catch((err) => { console.warn(`model slot ${kind}: ${file} failed to load`, err); return null; }));
    const src = await cache.get(file)!;
    if (!src || !root.parent) continue; // failed, or the map was switched while loading
    const box = new THREE.Box3().setFromObject(src), size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
    if (size.x <= 0 || size.y <= 0 || size.z <= 0) continue;
    // lay the model's long horizontal side along local X
    const turn = size.z > size.x ? Math.PI / 2 : 0;
    const sx = turn ? size.z : size.x, sz = turn ? size.x : size.z;
    for (const p of placements.get(kind)!) {
      const hTarget = e.height ?? DEFAULT_HEIGHT[kind];
      const s = (hTarget ? hTarget / size.y : Math.min(p.len / sx, p.h / size.y, p.wid / sz)) * (e.scale ?? 1);
      const inner = src.clone(true);
      inner.position.set(-centre.x, -box.min.y, -centre.z);
      const holder = new THREE.Group();
      holder.add(inner);
      holder.scale.setScalar(s);
      holder.rotation.y = p.rot + turn + (e.rotY ?? 0);
      holder.position.set(p.cx, p.y0, p.cz);
      if (shadows) holder.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      root.add(holder);
    }
    const g = groups.get(kind);
    if (g) g.visible = false;
  }
}
