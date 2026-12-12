import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fitAuthoredWeapon, parseWeaponSlots } from '../src/client/render/weaponSlots';

/** A stand-in built-in gun: body 0.1 tall, front at z = -0.6, back at z = 0.4, plus an optic and a muzzle. */
function builtIn() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 1.0)); body.position.set(0, 0, -0.1); g.add(body);
  const optic = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05)); optic.position.set(0, 0.1, 0); g.add(optic);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -0.62); g.add(muzzle);
  return { g, body, optic, muzzle, sight: new Set<THREE.Object3D>([optic]) };
}
/** An authored model pointing along +X, in centimetres (200 long, 30 tall), sitting above its origin. */
function authored() {
  const m = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(200, 30, 10)); mesh.position.set(40, 50, 3); m.add(mesh);
  return m;
}
const boxOf = (o: THREE.Object3D) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o); };

describe('weapon model slots', () => {
  it('parses the manifest section and skips bad entries', () => {
    const s = parseWeaponSlots({
      vk7: { file: 'rifle.glb', rotY: 3.14159, offset: [0, 0.01, 0], keepSight: false },
      p4: { file: '/guns/pistol.glb', scale: 1.1 },
      knife: { file: '../secret.glb' }, // path escape
      bv12: { file: 'shotgun.fbx' },    // wrong format
      laser: { file: 'laser.glb' },     // no such weapon
      rk9: { file: 'smg.glb', offset: [1, 2] }, // malformed offset is dropped, entry kept
    });
    expect([...s.keys()].sort()).toEqual(['p4', 'rk9', 'vk7']);
    expect(s.get('vk7')).toMatchObject({ file: 'rifle.glb', rotY: 3.14159, keepSight: false, offset: [0, 0.01, 0] });
    expect(s.get('p4')!.file).toBe('guns/pistol.glb');
    expect(s.get('rk9')!.offset).toBeUndefined();
    expect(parseWeaponSlots(undefined).size).toBe(0);
  });

  it('fits the model to the built-in gun: turned along Z, same length, fronts lined up, optic kept', () => {
    const { g, body, optic, muzzle, sight } = builtIn();
    fitAuthoredWeapon(g, authored(), { file: 'x.glb' }, sight, muzzle);
    expect(g.children).not.toContain(body);        // built-in body hidden
    expect(g.children).toContain(optic);           // optic kept by default
    expect(g.children).toContain(muzzle);
    const holder = g.getObjectByName('authored')!;
    const b = boxOf(holder), size = b.getSize(new THREE.Vector3());
    expect(size.z).toBeCloseTo(1.0, 5);            // length of the built-in body
    expect(size.x).toBeCloseTo(10 / 200, 5);       // proportions kept
    expect(b.min.z).toBeCloseTo(-0.6, 5);          // front ends line up
    expect((b.min.y + b.max.y) / 2).toBeCloseTo(0, 5); // centred on the body height
    expect((b.min.x + b.max.x) / 2).toBeCloseTo(0, 5);
    expect(muzzle.position.z).toBeCloseTo(-0.62, 5); // muzzle (tracers) unchanged
  });

  it('applies keepSight, scale, offset and sightY', () => {
    const { g, optic, muzzle, sight } = builtIn();
    const r = fitAuthoredWeapon(g, authored(), { file: 'x.glb', keepSight: false, scale: 1.2, offset: [0, 0.02, -0.05], sightY: 0.09 }, sight, muzzle);
    expect(g.children).not.toContain(optic);
    expect(r.sightY).toBe(0.09);
    const b = boxOf(g.getObjectByName('authored')!);
    expect(b.max.z - b.min.z).toBeCloseTo(1.2, 5);
    expect(b.min.z).toBeCloseTo(-0.65, 5);
    expect((b.min.y + b.max.y) / 2).toBeCloseTo(0.02, 5);
    expect(muzzle.position.z).toBeCloseTo(-0.67, 5);
  });

  it('rotY turns a backwards model round without changing its fitted length', () => {
    const { g, muzzle, sight } = builtIn();
    fitAuthoredWeapon(g, authored(), { file: 'x.glb', rotY: Math.PI }, sight, muzzle);
    const b = boxOf(g.getObjectByName('authored')!);
    expect(b.max.z - b.min.z).toBeCloseTo(1.0, 5);
    expect(b.min.z).toBeCloseTo(-0.6, 5);
  });
});
