import * as THREE from 'three';

/**
 * Axis-aligned box with world-scaled UVs (textures keep a constant texel density
 * regardless of box size, so merged level geometry tiles cleanly).
 */
export function worldBox(min: number[], max: number[], tile = 4): THREE.BufferGeometry {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const face = (corners: number[][], n: number[], u: (p: number[]) => number, v: (p: number[]) => number) => {
    const base = pos.length / 3;
    for (const p of corners) { pos.push(...p); nor.push(...n); uv.push(u(p) / tile, v(p) / tile); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  face([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], (p) => -p[2], (p) => p[1]);
  face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], (p) => p[2], (p) => p[1]);
  face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], (p) => p[0], (p) => -p[2]);
  face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], (p) => p[0], (p) => p[2]);
  face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], (p) => p[0], (p) => p[1]);
  face([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], (p) => -p[0], (p) => p[1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Wedge (ramp) geometry: sloped top from y0 at the min end of `axis` to y1 at the max end. */
export function wedge(minX: number, maxX: number, minZ: number, maxZ: number, axis: 'x' | 'z', y0: number, y1: number, tile = 4): THREE.BufferGeometry {
  const base = Math.min(y0, y1);
  const h = (x: number, z: number) => axis === 'z' ? (z === minZ ? y0 : y1) : (x === minX ? y0 : y1);
  const P = (x: number, z: number, top: boolean) => [x, top ? h(x, z) : base, z];
  const tris: number[][][] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => { tris.push([a, b, c], [a, c, d]); };
  // top (sloped)
  quad(P(minX, maxZ, true), P(maxX, maxZ, true), P(maxX, minZ, true), P(minX, minZ, true));
  // sides
  quad(P(minX, minZ, false), P(maxX, minZ, false), P(maxX, minZ, true), P(minX, minZ, true));
  quad(P(maxX, maxZ, false), P(minX, maxZ, false), P(minX, maxZ, true), P(maxX, maxZ, true));
  quad(P(minX, maxZ, false), P(minX, minZ, false), P(minX, minZ, true), P(minX, maxZ, true));
  quad(P(maxX, minZ, false), P(maxX, maxZ, false), P(maxX, maxZ, true), P(maxX, minZ, true));
  const pos: number[] = [], uv: number[] = [];
  for (const t of tris) {
    const e1 = new THREE.Vector3().subVectors(new THREE.Vector3(...t[1]), new THREE.Vector3(...t[0]));
    const e2 = new THREE.Vector3().subVectors(new THREE.Vector3(...t[2]), new THREE.Vector3(...t[0]));
    const n = new THREE.Vector3().crossVectors(e1, e2);
    if (n.lengthSq() < 1e-8) continue; // degenerate (zero-height side)
    n.normalize();
    for (const p of t) {
      pos.push(...p);
      if (Math.abs(n.y) > 0.5) uv.push(p[0] / tile, p[2] / tile);
      else if (Math.abs(n.x) > 0.5) uv.push(p[2] / tile, p[1] / tile);
      else uv.push(p[0] / tile, p[1] / tile);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
