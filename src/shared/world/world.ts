import type { MapDef, RampDef } from '../map/types';
import { rayAabb, type Vec3 } from '../math';

/**
 * Static collision world built from a MapDef.
 * Solids are stored in flat typed arrays so per-tick queries allocate nothing.
 */
export class World {
  readonly map: MapDef;
  readonly n: number;
  private readonly b: Float32Array; // [minX,minY,minZ,maxX,maxY,maxZ] * n
  readonly ramps: RampDef[];
  rayCount = 0; // profiling counter

  constructor(map: MapDef) {
    this.map = map;
    this.n = map.solids.length;
    this.b = new Float32Array(this.n * 6);
    map.solids.forEach((s, i) => {
      this.b.set([s.min[0], s.min[1], s.min[2], s.max[0], s.max[1], s.max[2]], i * 6);
    });
    this.ramps = map.ramps;
  }

  /** Height of a ramp's surface at (x,z), clamped to the ramp's extent. */
  static rampHeight(r: RampDef, x: number, z: number): number {
    if (r.axis === 'z') {
      const t = Math.min(1, Math.max(0, (z - r.minZ) / (r.maxZ - r.minZ)));
      return r.y0 + (r.y1 - r.y0) * t;
    }
    const t = Math.min(1, Math.max(0, (x - r.minX) / (r.maxX - r.minX)));
    return r.y0 + (r.y1 - r.y0) * t;
  }

  static rampBase(r: RampDef): number { return Math.min(r.y0, r.y1); }

  /**
   * Highest walkable surface under a circle at (x,z) with top <= maxY.
   * Returns -Infinity if nothing is below.
   */
  groundHeight(x: number, z: number, r: number, maxY: number): number {
    let best = -Infinity;
    const b = this.b;
    for (let i = 0, o = 0; i < this.n; i++, o += 6) {
      const top = b[o + 4];
      if (top > maxY || top <= best) continue;
      if (x + r <= b[o] || x - r >= b[o + 3] || z + r <= b[o + 2] || z - r >= b[o + 5]) continue;
      best = top;
    }
    for (const rp of this.ramps) {
      if (x < rp.minX - 0.05 || x > rp.maxX + 0.05 || z < rp.minZ - 0.05 || z > rp.maxZ + 0.05) continue;
      const h = World.rampHeight(rp, x, z);
      if (h <= maxY && h > best) best = h;
    }
    return best;
  }

  /**
   * Push a vertical cylinder out of solids it overlaps between (feetY + step) and headY.
   * Modifies pos.x / pos.z. Returns true if a collision occurred.
   */
  resolveHorizontal(pos: Vec3, r: number, height: number, step: number): boolean {
    let hit = false;
    const lo = pos.y + step, hi = pos.y + height;
    const b = this.b;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (let i = 0, o = 0; i < this.n; i++, o += 6) {
        if (b[o + 4] <= lo || b[o + 1] >= hi) continue;
        if (this.pushOutRect(pos, r, b[o], b[o + 2], b[o + 3], b[o + 5])) { moved = true; hit = true; }
      }
      for (const rp of this.ramps) {
        if (pos.x + r <= rp.minX || pos.x - r >= rp.maxX || pos.z + r <= rp.minZ || pos.z - r >= rp.maxZ) continue;
        if (World.rampBase(rp) >= hi) continue;
        // sample the surface at the closest point of the ramp to the player
        const cx = Math.min(rp.maxX, Math.max(rp.minX, pos.x));
        const cz = Math.min(rp.maxZ, Math.max(rp.minZ, pos.z));
        const h = World.rampHeight(rp, cx, cz);
        if (h <= lo) continue;
        // standing on (or slightly sunk into) the slope: vertical resolution lifts us, never push sideways
        const inside = pos.x >= rp.minX && pos.x <= rp.maxX && pos.z >= rp.minZ && pos.z <= rp.maxZ;
        if (inside && h - pos.y < 1.0) continue;
        if (this.pushOutRect(pos, r, rp.minX, rp.minZ, rp.maxX, rp.maxZ)) { moved = true; hit = true; }
      }
      if (!moved) break;
    }
    return hit;
  }

  private pushOutRect(pos: Vec3, r: number, minX: number, minZ: number, maxX: number, maxZ: number): boolean {
    const cx = Math.min(maxX, Math.max(minX, pos.x));
    const cz = Math.min(maxZ, Math.max(minZ, pos.z));
    let dx = pos.x - cx, dz = pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= r * r) return false;
    if (d2 > 1e-10) {
      const d = Math.sqrt(d2);
      const push = r - d + 1e-4;
      pos.x += (dx / d) * push; pos.z += (dz / d) * push;
    } else {
      // centre inside the rectangle: leave by the nearest edge
      const l = pos.x - minX, rr = maxX - pos.x, f = pos.z - minZ, bk = maxZ - pos.z;
      const m = Math.min(l, rr, f, bk);
      if (m === l) pos.x = minX - r - 1e-4; else if (m === rr) pos.x = maxX + r + 1e-4;
      else if (m === f) pos.z = minZ - r - 1e-4; else pos.z = maxZ + r + 1e-4;
      dx = dz = 0;
    }
    return true;
  }

  /** Lowest solid bottom above fromY overlapping the circle, below toY. Infinity if none. */
  ceiling(x: number, z: number, r: number, fromY: number, toY: number): number {
    let best = Infinity;
    const b = this.b;
    for (let i = 0, o = 0; i < this.n; i++, o += 6) {
      const bot = b[o + 1];
      if (bot < fromY || bot > toY || bot >= best) continue;
      if (x + r <= b[o] || x - r >= b[o + 3] || z + r <= b[o + 2] || z - r >= b[o + 5]) continue;
      best = bot;
    }
    return best;
  }

  /** True if a cylinder at pos overlaps any solid between y0 and y1. */
  overlaps(x: number, z: number, r: number, y0: number, y1: number): boolean {
    const b = this.b;
    for (let i = 0, o = 0; i < this.n; i++, o += 6) {
      if (b[o + 4] <= y0 || b[o + 1] >= y1) continue;
      if (x + r <= b[o] || x - r >= b[o + 3] || z + r <= b[o + 2] || z - r >= b[o + 5]) continue;
      return true;
    }
    for (const rp of this.ramps) {
      if (x + r <= rp.minX || x - r >= rp.maxX || z + r <= rp.minZ || z - r >= rp.maxZ) continue;
      const cx = Math.min(rp.maxX, Math.max(rp.minX, x)), cz = Math.min(rp.maxZ, Math.max(rp.minZ, z));
      if (World.rampHeight(rp, cx, cz) > y0 && World.rampBase(rp) < y1) return true;
    }
    return false;
  }

  /**
   * Distance along a normalised ray to the first static obstacle, or maxDist.
   */
  raycast(o: Vec3, d: Vec3, maxDist: number): number {
    this.rayCount++;
    let best = maxDist;
    const b = this.b;
    for (let i = 0, k = 0; i < this.n; i++, k += 6) {
      const t = rayAabb(o.x, o.y, o.z, d.x, d.y, d.z, b[k], b[k + 1], b[k + 2], b[k + 3], b[k + 4], b[k + 5], best);
      if (t >= 0 && t < best) best = t;
    }
    for (const rp of this.ramps) {
      const base = World.rampBase(rp) - 0.01;
      const top = Math.max(rp.y0, rp.y1);
      const t0 = rayAabb(o.x, o.y, o.z, d.x, d.y, d.z, rp.minX, base, rp.minZ, rp.maxX, top, rp.maxZ, best);
      if (t0 < 0) continue;
      // exit distance: march to the far side of the box
      const tExit = this.aabbExit(o, d, rp.minX, base, rp.minZ, rp.maxX, top, rp.maxZ, best);
      const f = (t: number) => (o.y + d.y * t) - World.rampHeight(rp, o.x + d.x * t, o.z + d.z * t);
      const f0 = f(t0);
      if (f0 <= 0) { if (t0 < best) best = t0; continue; }
      const f1 = f(tExit);
      if (f1 <= 0) {
        const t = t0 + (tExit - t0) * (f0 / (f0 - f1));
        if (t < best) best = t;
      }
    }
    return best;
  }

  private aabbExit(o: Vec3, d: Vec3, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, maxDist: number): number {
    let tmax = maxDist;
    const axes: [number, number, number, number][] = [[o.x, d.x, minX, maxX], [o.y, d.y, minY, maxY], [o.z, d.z, minZ, maxZ]];
    for (const [oo, dd, mn, mx] of axes) {
      if (Math.abs(dd) < 1e-9) continue;
      const t1 = (mn - oo) / dd, t2 = (mx - oo) / dd;
      const far = Math.max(t1, t2);
      if (far < tmax) tmax = far;
    }
    return tmax;
  }

  /** True if the straight segment a->b is not blocked by static geometry. */
  segmentClear(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-6) return true;
    const dir = this.tmpDir;
    dir.x = dx / len; dir.y = dy / len; dir.z = dz / len;
    return this.raycast(a, dir, len) >= len - 1e-3;
  }
  private tmpDir: Vec3 = { x: 0, y: 0, z: 0 };
}
