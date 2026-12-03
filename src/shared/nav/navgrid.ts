import { PLAYER } from '../config';
import type { Vec3 } from '../math';
import { World } from '../world/world';

export const EDGE_WALK = 0;
export const EDGE_DROP = 1;

const EDGE_PROBES: [number, number][] = [[0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]];
const DIRS8: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * Multi-level navigation grid generated automatically from the collision world.
 * Each grid cell may contain several walkable nodes at different heights
 * (lower pit, main floor, walkways), so ramps, bridges and drop-downs are
 * represented naturally. Works for any MapDef without hand-authoring.
 */
export class NavGrid {
  readonly cell: number;
  readonly minX: number; readonly minZ: number;
  readonly w: number; readonly h: number;
  count = 0;
  x!: Float32Array; y!: Float32Array; z!: Float32Array;
  /** Bitmask of 8 directions in which solid cover is adjacent at chest height. */
  cover!: Uint8Array;
  /** Normalised height class: 0 low, 1 floor, 2 high ground. */
  zone!: Int16Array;
  edgeStart!: Int32Array; edgeTo!: Int32Array; edgeCost!: Float32Array; edgeKind!: Uint8Array;
  private cells: Int32Array[] = []; // per cell: node ids
  readonly world: World;

  constructor(world: World, cell = 1) {
    this.world = world;
    this.cell = cell;
    const b = world.map.bounds;
    this.minX = b.minX; this.minZ = b.minZ;
    this.w = Math.ceil((b.maxX - b.minX) / cell);
    this.h = Math.ceil((b.maxZ - b.minZ) / cell);
    this.build();
  }

  cellOf(x: number, z: number): number {
    const ix = Math.floor((x - this.minX) / this.cell), iz = Math.floor((z - this.minZ) / this.cell);
    if (ix < 0 || iz < 0 || ix >= this.w || iz >= this.h) return -1;
    return iz * this.w + ix;
  }

  nodesInCell(c: number): Int32Array { return c >= 0 ? this.cells[c] : EMPTY; }

  private build() {
    const world = this.world, map = world.map;
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    const cellLists: number[][] = [];
    const clearR = PLAYER.radius + 0.08;
    for (let iz = 0; iz < this.h; iz++) for (let ix = 0; ix < this.w; ix++) {
      const cx = this.minX + (ix + 0.5) * this.cell, cz = this.minZ + (iz + 0.5) * this.cell;
      const cands: number[] = [];
      for (const s of map.solids) {
        if (cx >= s.min[0] && cx <= s.max[0] && cz >= s.min[2] && cz <= s.max[2]) cands.push(s.max[1]);
      }
      for (const r of world.ramps) {
        if (cx >= r.minX && cx <= r.maxX && cz >= r.minZ && cz <= r.maxZ) cands.push(World.rampHeight(r, cx, cz));
      }
      const list: number[] = [];
      for (const hgt of cands) {
        if (hgt < map.killY + 1) continue;
        // must be the top-most surface at this point (not buried)
        const g = world.groundHeight(cx, cz, 0.05, hgt + 0.02);
        if (Math.abs(g - hgt) > 0.05) continue;
        if (world.overlaps(cx, cz, clearR, hgt + 0.36, hgt + PLAYER.height - 0.05)) continue;
        if (world.overlaps(cx, cz, 0.05, hgt + 0.05, hgt + PLAYER.height - 0.05)) continue;
        if (this.inHazard(cx, hgt, cz)) continue;
        // keep a margin from drop-off edges (ramp sides, walkway edges)
        let edge = false;
        for (const [ox, oz] of EDGE_PROBES) {
          if (world.groundHeight(cx + ox, cz + oz, 0.02, hgt + 0.3) < hgt - 0.5) { edge = true; break; }
        }
        if (edge) continue;
        if (list.some((id) => Math.abs(ys[id] - hgt) < 0.3)) continue;
        list.push(xs.length);
        xs.push(cx); ys.push(hgt); zs.push(cz);
      }
      cellLists.push(list);
    }

    // edges
    const adj: { to: number; cost: number; kind: number }[][] = xs.map(() => []);
    const n = xs.length;
    for (let i = 0; i < n; i++) {
      const ix = Math.floor((xs[i] - this.minX) / this.cell), iz = Math.floor((zs[i] - this.minZ) / this.cell);
      for (const [dx, dz] of DIRS8) {
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= this.w || jz >= this.h) continue;
        for (const j of cellLists[jz * this.w + jx]) {
          const dy = ys[j] - ys[i];
          const horiz = Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
          if (Math.abs(dy) <= PLAYER.stepHeight - 0.1) {
            if (!this.midpointOk(xs[i], ys[i], zs[i], xs[j], ys[j], zs[j])) continue;
            if (dx !== 0 && dz !== 0) {
              // no corner cutting: both orthogonal cells must be walkable at a similar height
              if (!this.hasNodeNear(cellLists, ix + dx, iz, (ys[i] + ys[j]) / 2, xs, ys) ||
                  !this.hasNodeNear(cellLists, ix, iz + dz, (ys[i] + ys[j]) / 2, xs, ys)) continue;
            }
            adj[i].push({ to: j, cost: Math.hypot(horiz, dy), kind: EDGE_WALK });
          } else if (dy < 0 && dy >= -6.5 && dx * dz === 0) {
            // drop-down: column above the landing node must be open up to our head
            if (world.overlaps(xs[j], zs[j], PLAYER.radius, ys[j] + 0.3, ys[i] + PLAYER.height)) continue;
            const mx = (xs[i] + xs[j]) / 2, mz = (zs[i] + zs[j]) / 2;
            if (world.groundHeight(mx, mz, 0.05, ys[i] + 0.1) > ys[i] - 0.6) continue;
            adj[i].push({ to: j, cost: horiz + 1.5 + -dy * 0.3, kind: EDGE_DROP });
          }
        }
      }
    }

    // keep the largest component reachable by walking (two-way edges)
    const comp = new Int32Array(n).fill(-1);
    let best = -1, bestSize = 0, c = 0;
    for (let s = 0; s < n; s++) {
      if (comp[s] >= 0) continue;
      const stack = [s]; comp[s] = c; let size = 0;
      while (stack.length) {
        const u = stack.pop()!; size++;
        for (const e of adj[u]) if (e.kind === EDGE_WALK && comp[e.to] < 0) { comp[e.to] = c; stack.push(e.to); }
      }
      if (size > bestSize) { bestSize = size; best = c; }
      c++;
    }
    const remap = new Int32Array(n).fill(-1);
    let k = 0;
    for (let i = 0; i < n; i++) if (comp[i] === best) remap[i] = k++;
    this.count = k;
    this.x = new Float32Array(k); this.y = new Float32Array(k); this.z = new Float32Array(k);
    const starts = new Int32Array(k + 1);
    const to: number[] = [], cost: number[] = [], kind: number[] = [];
    for (let i = 0; i < n; i++) {
      const id = remap[i]; if (id < 0) continue;
      this.x[id] = xs[i]; this.y[id] = ys[i]; this.z[id] = zs[i];
      starts[id] = to.length;
      for (const e of adj[i]) {
        const t = remap[e.to]; if (t < 0) continue;
        to.push(t); cost.push(e.cost); kind.push(e.kind);
      }
      starts[id + 1] = to.length;
    }
    this.edgeStart = starts;
    this.edgeTo = Int32Array.from(to); this.edgeCost = Float32Array.from(cost); this.edgeKind = Uint8Array.from(kind);
    this.cells = cellLists.map((l) => Int32Array.from(l.map((i) => remap[i]).filter((i) => i >= 0)));

    // cover + height class
    this.cover = new Uint8Array(k);
    this.zone = new Int16Array(k);
    const o = { x: 0, y: 0, z: 0 }, d = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < k; i++) {
      let mask = 0;
      for (let di = 0; di < 8; di++) {
        const [dx, dz] = DIRS8[di];
        const l = Math.hypot(dx, dz);
        o.x = this.x[i]; o.y = this.y[i] + 1.35; o.z = this.z[i];
        d.x = dx / l; d.y = 0; d.z = dz / l;
        if (world.raycast(o, d, 1.3) < 1.3) mask |= 1 << di;
      }
      this.cover[i] = mask;
      this.zone[i] = this.y[i] < -2 ? 0 : this.y[i] > 2.5 ? 2 : 1;
    }
  }

  private hasNodeNear(cells: number[][], ix: number, iz: number, y: number, _xs: number[], ys: number[]) {
    if (ix < 0 || iz < 0 || ix >= this.w || iz >= this.h) return false;
    return cells[iz * this.w + ix].some((id) => Math.abs(ys[id] - y) < 0.8);
  }

  private midpointOk(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, my = (ay + by) / 2;
    const g = this.world.groundHeight(mx, mz, 0.1, Math.max(ay, by) + 0.1);
    if (g < my - 0.6) return false; // gap between the two cells
    return !this.world.overlaps(mx, mz, PLAYER.radius, Math.max(ay, by) + 0.36, Math.max(ay, by) + PLAYER.height - 0.05);
  }

  inHazard(x: number, y: number, z: number): boolean {
    for (const hz of this.world.map.hazards) {
      if (y < hz.yMin - 0.5 || y > hz.yMax) continue;
      if (Math.hypot(x - hz.center.x, z - hz.center.z) < hz.radius + 0.6) return true;
    }
    return false;
  }

  /** Closest node to a world position (prefers nodes at or below the position). */
  nearest(p: Vec3, maxRing = 4): number {
    const ix = Math.floor((p.x - this.minX) / this.cell), iz = Math.floor((p.z - this.minZ) / this.cell);
    let best = -1, bestD = Infinity;
    for (let ring = 0; ring <= maxRing; ring++) {
      for (let dz = -ring; dz <= ring; dz++) for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= this.w || jz >= this.h) continue;
        for (const id of this.cells[jz * this.w + jx]) {
          const dy = this.y[id] - p.y;
          const vy = dy > 0.7 ? dy * 4 : Math.abs(dy) * 1.5; // nodes above us are unlikely to be "ours"
          const d = Math.hypot(this.x[id] - p.x, this.z[id] - p.z) + vy;
          if (d < bestD) { bestD = d; best = id; }
        }
      }
      if (best >= 0 && ring >= 1) break;
    }
    return best;
  }

  pos(id: number, out: Vec3): Vec3 { out.x = this.x[id]; out.y = this.y[id]; out.z = this.z[id]; return out; }

  /** Node at (x,z) whose height is close to y, or -1. */
  nodeAt(x: number, z: number, y: number, tol = 0.75): number {
    const c = this.cellOf(x, z);
    if (c < 0) return -1;
    for (const id of this.cells[c]) if (Math.abs(this.y[id] - y) <= tol) return id;
    return -1;
  }

  /** True if a character can walk in a straight line between two nodes. */
  walkable(a: number, b: number): boolean {
    const ax = this.x[a], ay = this.y[a], az = this.z[a];
    const bx = this.x[b], by = this.y[b], bz = this.z[b];
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.ceil(dist / (this.cell * 0.5));
    let prevY = ay;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const id = this.nodeAt(x, z, prevY, PLAYER.stepHeight + 0.1);
      if (id < 0) return false;
      // also make sure the body fits between the sample and neighbouring cells
      prevY = this.y[id];
    }
    return Math.abs(prevY - by) <= PLAYER.stepHeight + 0.1;
  }

  /** Number of directions with adjacent cover. */
  coverCount(id: number): number {
    let m = this.cover[id], c = 0;
    while (m) { c += m & 1; m >>= 1; }
    return c;
  }
}

const EMPTY = new Int32Array(0);
