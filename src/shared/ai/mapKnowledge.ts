import { PLAYER } from '../config';
import type { ZoneDef } from '../map/types';
import { v3, type Vec3 } from '../math';
import type { NavGrid } from '../nav/navgrid';
import { Pathfinder } from '../nav/pathfinder';
import type { Rng } from '../rng';

/**
 * Map understanding shared by every bot in a match: zones, tactical points,
 * cover queries and a per-team "danger map" that remembers where fights went badly.
 * Everything is derived from the MapDef + NavGrid, so new maps need no AI changes.
 */
export class MapKnowledge {
  readonly pathfinder: Pathfinder;
  readonly zones: ZoneDef[];
  readonly zoneNodes: Map<string, number[]> = new Map();
  readonly nodeZone: Int16Array;
  /** Danger per coarse cell per team (decays over time). */
  private danger: Float32Array[];
  private coarse = 4;
  private cw: number; private ch: number;
  readonly nodeCoarse: Int32Array;
  readonly holdNodes: number[][] = [[], []];
  readonly overwatchNodes: number[][] = [[], []];
  readonly flankNodes: number[][] = [[], []];
  readonly highNodes: number[] = [];
  readonly ammoNodes: number[] = [];
  rayBudgetUsed = 0;

  constructor(readonly nav: NavGrid) {
    const map = nav.world.map;
    this.pathfinder = new Pathfinder(nav);
    this.zones = map.zones;
    this.nodeZone = new Int16Array(nav.count).fill(-1);
    for (let i = 0; i < nav.count; i++) {
      const zi = this.zoneIndexAt(nav.x[i], nav.y[i], nav.z[i]);
      this.nodeZone[i] = zi;
      if (zi >= 0) {
        const id = this.zones[zi].id;
        if (!this.zoneNodes.has(id)) this.zoneNodes.set(id, []);
        this.zoneNodes.get(id)!.push(i);
      }
      if (nav.y[i] > 2.5) this.highNodes.push(i);
    }
    const b = map.bounds;
    this.cw = Math.ceil((b.maxX - b.minX) / this.coarse);
    this.ch = Math.ceil((b.maxZ - b.minZ) / this.coarse);
    this.danger = [new Float32Array(this.cw * this.ch), new Float32Array(this.cw * this.ch)];
    this.nodeCoarse = new Int32Array(nav.count);
    for (let i = 0; i < nav.count; i++) this.nodeCoarse[i] = this.coarseOf(nav.x[i], nav.z[i]);
    for (const tp of map.tacticalPoints) {
      const id = nav.nearest(tp.pos);
      if (id < 0) continue;
      const teams = tp.team === undefined ? [0, 1] : [tp.team];
      for (const t of teams) {
        (tp.type === 'hold' ? this.holdNodes : tp.type === 'overwatch' ? this.overwatchNodes : this.flankNodes)[t].push(id);
      }
    }
    for (const s of map.ammoStations) this.ammoNodes.push(nav.nearest(s));
  }

  zoneIndexAt(x: number, y: number, z: number): number {
    let best = -1;
    for (let i = 0; i < this.zones.length; i++) {
      const zn = this.zones[i];
      if (x >= zn.min[0] && x <= zn.max[0] && z >= zn.min[1] && z <= zn.max[1] && y >= zn.yMin && y <= zn.yMax) {
        // prefer the most specific (smallest) zone
        if (best < 0 || area(zn) < area(this.zones[best])) best = i;
      }
    }
    return best;
  }

  zoneAt(p: Vec3): ZoneDef | null {
    const i = this.zoneIndexAt(p.x, p.y, p.z);
    return i >= 0 ? this.zones[i] : null;
  }

  private coarseOf(x: number, z: number): number {
    const b = this.nav.world.map.bounds;
    const cx = Math.min(this.cw - 1, Math.max(0, Math.floor((x - b.minX) / this.coarse)));
    const cz = Math.min(this.ch - 1, Math.max(0, Math.floor((z - b.minZ) / this.coarse)));
    return cz * this.cw + cx;
  }

  /** Record that something bad happened to `team` at p (death = 1, damage = small). */
  addDanger(team: number, p: Vec3, amount: number) {
    const d = this.danger[team];
    const c = this.coarseOf(p.x, p.z);
    const cx = c % this.cw, cz = Math.floor(c / this.cw);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx, z = cz + dz;
      if (x < 0 || z < 0 || x >= this.cw || z >= this.ch) continue;
      d[z * this.cw + x] += amount * (dx === 0 && dz === 0 ? 1 : 0.4);
    }
  }

  decayDanger(dt: number) {
    const k = Math.exp(-dt / 30);
    for (const d of this.danger) for (let i = 0; i < d.length; i++) d[i] *= k;
  }

  dangerAt(team: number, node: number): number { return this.danger[team][this.nodeCoarse[node]]; }

  randomNodeInZone(zoneId: string, rng: Rng): number {
    const l = this.zoneNodes.get(zoneId);
    return l && l.length ? l[Math.floor(rng.next() * l.length)] : -1;
  }

  /** Nodes within radius of p (horizontal), sampled sparsely for speed. */
  nodesNear(p: Vec3, radius: number, stride = 1, maxDy = 2.5): number[] {
    const nav = this.nav, out: number[] = [];
    const r = Math.ceil(radius / nav.cell);
    const cx = Math.floor((p.x - nav.minX) / nav.cell), cz = Math.floor((p.z - nav.minZ) / nav.cell);
    for (let dz = -r; dz <= r; dz += stride) for (let dx = -r; dx <= r; dx += stride) {
      const x = cx + dx, z = cz + dz;
      if (x < 0 || z < 0 || x >= nav.w || z >= nav.h) continue;
      if (dx * dx + dz * dz > r * r) continue;
      for (const id of nav.nodesInCell(z * nav.w + x)) if (Math.abs(nav.y[id] - p.y) <= maxDy) out.push(id);
    }
    return out;
  }

  /**
   * Find a cover node near `from` that hides the bot from `threat`, ideally with a
   * peek spot next to it. Uses at most `maxRays` raycasts.
   */
  findCover(from: Vec3, threat: Vec3, radius: number, maxRays = 14, avoid?: (n: number) => boolean): { cover: number; peek: number } | null {
    const nav = this.nav;
    const cands = this.nodesNear(from, radius, 1).filter((n) => nav.cover[n] !== 0 && (!avoid || !avoid(n)));
    // cheap pre-score: closer is better, cover on the threat-facing side is better
    const tdx = threat.x - from.x, tdz = threat.z - from.z;
    const scored = cands.map((n) => {
      const d = Math.hypot(nav.x[n] - from.x, nav.z[n] - from.z);
      const toThreat = Math.hypot(threat.x - nav.x[n], threat.z - nav.z[n]);
      const away = (nav.x[n] - from.x) * tdx + (nav.z[n] - from.z) * tdz; // moving towards threat is risky
      return { n, s: d * 1.0 - toThreat * 0.15 + (away > 0 ? 3 : 0) + (toThreat < 6 ? 20 : 0) };
    });
    scored.sort((a, b) => a.s - b.s);
    const eye = v3(), te = v3(threat.x, threat.y + PLAYER.eyeHeight, threat.z);
    let rays = 0;
    for (const { n } of scored) {
      if (rays >= maxRays) break;
      eye.x = nav.x[n]; eye.y = nav.y[n] + 1.45; eye.z = nav.z[n];
      rays++;
      if (nav.world.segmentClear(te, eye)) continue; // exposed
      // look for a peek node 1..3m away that can see the threat
      let peek = -1;
      for (let e = nav.edgeStart[n]; e < nav.edgeStart[n + 1] && rays < maxRays + 6; e++) {
        const m = nav.edgeTo[e];
        for (let e2 = nav.edgeStart[m]; e2 < nav.edgeStart[m + 1]; e2++) {
          const k = nav.edgeTo[e2];
          if (k === n) continue;
          eye.x = nav.x[k]; eye.y = nav.y[k] + 1.5; eye.z = nav.z[k];
          rays++;
          if (nav.world.segmentClear(te, eye)) { peek = k; break; }
          if (rays >= maxRays + 6) break;
        }
        if (peek >= 0) break;
      }
      this.rayBudgetUsed += rays;
      return { cover: n, peek: peek >= 0 ? peek : n };
    }
    this.rayBudgetUsed += rays;
    return null;
  }

  /** A node away from threats, near friends - used for retreating. */
  findRetreat(from: Vec3, threats: Vec3[], friends: Vec3[], rng: Rng, radius = 18): number {
    const nav = this.nav;
    const cands = this.nodesNear(from, radius, 2, 6);
    let best = -1, bestS = -Infinity;
    const eye = v3(), te = v3();
    let rays = 0;
    for (const n of cands) {
      let s = 0;
      for (const t of threats) s += Math.min(30, Math.hypot(nav.x[n] - t.x, nav.z[n] - t.z));
      for (const f of friends) s -= Math.min(20, Math.hypot(nav.x[n] - f.x, nav.z[n] - f.z)) * 0.4;
      s += nav.coverCount(n) * 1.5 + rng.next();
      if (s <= bestS) continue;
      // must be hidden from the closest threat
      if (threats.length && rays < 10) {
        const t = threats[0];
        te.x = t.x; te.y = t.y + PLAYER.eyeHeight; te.z = t.z;
        eye.x = nav.x[n]; eye.y = nav.y[n] + 1.4; eye.z = nav.z[n];
        rays++;
        if (nav.world.segmentClear(te, eye)) continue;
      }
      bestS = s; best = n;
    }
    this.rayBudgetUsed += rays;
    return best;
  }
}

function area(z: ZoneDef) { return (z.max[0] - z.min[0]) * (z.max[1] - z.min[1]); }
