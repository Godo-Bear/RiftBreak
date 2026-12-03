import { dist2D, v3, type Vec3 } from '../math';
import type { CostFn } from '../nav/pathfinder';
import type { Rng } from '../rng';
import type { Player } from '../sim/types';
import type { MapKnowledge } from './mapKnowledge';

export type NavStatus = 'idle' | 'moving' | 'arrived' | 'failed';

/**
 * Path following with stuck detection and staged recovery.
 * Movement always goes through the normal character controller - no teleporting.
 */
export class Navigator {
  status: NavStatus = 'idle';
  goal = v3();
  goalNode = -1;
  path: number[] = [];
  idx = 0;
  /** Desired world-space move direction (unit, XZ) for this tick. */
  readonly move = { x: 0, z: 0 };
  wantJump = false;
  wantSprint = false;

  // stuck handling
  private checkTimer = 0;
  private lastCheckPos = v3();
  private stuckLevel = 0;
  private sidestepTimer = 0;
  private sidestepDir = 1;
  private blocked = new Map<number, number>(); // node -> until time
  private repathTimer = 0;
  private costFn?: CostFn;
  private arriveDist = 1.2;
  stats = { stuckEvents: 0, recoveries: 0, failures: 0, paths: 0, longestStuck: 0 };
  private stuckSince = -1;
  private offPathTimer = 0;
  private lastNow = 0;

  constructor(private self: Player, private mk: MapKnowledge, private rng: Rng) {}

  /** Request movement to a position. Repaths only when the goal changes meaningfully. */
  goTo(p: Vec3, now: number, cost?: CostFn, arriveDist = 1.2, force = false): boolean {
    const nav = this.mk.nav;
    const moved = dist2D(p, this.goal) > 2.5 || Math.abs(p.y - this.goal.y) > 1.5;
    if (!force && this.status === 'moving' && !moved && this.repathTimer > 0) return true;
    const gn = nav.nearest(p);
    if (gn < 0) { this.fail(); return false; }
    if (moved || this.status !== 'moving') this.clearStuck(now); // a new destination starts fresh recovery
    this.goal.x = p.x; this.goal.y = p.y; this.goal.z = p.z;
    this.arriveDist = arriveDist;
    this.costFn = cost;
    return this.plan(gn, now);
  }

  goToNode(n: number, now: number, cost?: CostFn, arriveDist = 1.0, force = false): boolean {
    const nav = this.mk.nav;
    return this.goTo(v3(nav.x[n], nav.y[n], nav.z[n]), now, cost, arriveDist, force);
  }

  private plan(goalNode: number, now: number): boolean {
    const nav = this.mk.nav;
    const start = nav.nearest(this.self.pos);
    if (start < 0) { this.fail(); return false; }
    const blocked = this.blocked;
    const base = this.costFn;
    const cost: CostFn | undefined = blocked.size || base
      ? (n) => (base ? base(n) : 0) + ((blocked.get(n) ?? 0) > now ? 25 : 0)
      : undefined;
    const raw = this.mk.pathfinder.find(start, goalNode, cost);
    this.stats.paths++;
    if (!raw) { this.fail(); return false; }
    this.path = this.mk.pathfinder.smooth(raw);
    this.idx = this.path.length > 1 ? 1 : 0;
    this.goalNode = goalNode;
    this.status = 'moving';
    this.repathTimer = 2.5 + this.rng.next();
    this.checkTimer = 0.7;
    this.lastCheckPos.x = this.self.pos.x; this.lastCheckPos.y = this.self.pos.y; this.lastCheckPos.z = this.self.pos.z;
    return true;
  }

  /** End any stuck episode (recording its length) and restart the recovery ladder. */
  private clearStuck(now: number) {
    if (this.stuckSince >= 0) this.stats.longestStuck = Math.max(this.stats.longestStuck, now - this.stuckSince);
    this.stuckSince = -1;
    this.stuckLevel = 0;
    this.sidestepTimer = 0;
  }

  private fail() {
    this.clearStuck(this.lastNow);
    this.status = 'failed';
    this.path = [];
    this.stats.failures++;
  }

  stop() { this.clearStuck(this.lastNow); this.status = 'idle'; this.path = []; this.move.x = this.move.z = 0; }

  /** Reset progress tracking (e.g. while frozen during the match countdown). */
  pause() {
    this.checkTimer = 0.7;
    this.lastCheckPos.x = this.self.pos.x; this.lastCheckPos.y = this.self.pos.y; this.lastCheckPos.z = this.self.pos.z;
  }

  /** Is the goal reachable at all? (cheap check used to recognise unreachable enemies) */
  reachable(p: Vec3): boolean {
    const nav = this.mk.nav;
    const a = nav.nearest(this.self.pos), b = nav.nearest(p);
    if (a < 0 || b < 0) return false;
    if (dist2D(p, { x: nav.x[b], y: 0, z: nav.z[b] }) > 3 || Math.abs(nav.y[b] - p.y) > 2.5) return false;
    return this.mk.pathfinder.find(a, b, undefined, 2500) !== null;
  }

  update(dt: number, now: number, others: Player[]): void {
    this.wantJump = false;
    this.move.x = this.move.z = 0;
    this.lastNow = now;
    if (this.status !== 'moving') return;
    const nav = this.mk.nav, self = this.self;
    this.repathTimer -= dt;

    // arrival
    if (dist2D(self.pos, this.goal) < this.arriveDist && Math.abs(self.pos.y - this.goal.y) < 1.2) {
      this.clearStuck(now); this.status = 'arrived';
      return;
    }

    // advance waypoints
    while (this.idx < this.path.length) {
      const n = this.path[this.idx];
      const d = Math.hypot(nav.x[n] - self.pos.x, nav.z[n] - self.pos.z);
      const last = this.idx === this.path.length - 1;
      if (d < (last ? 0.5 : 0.8) && Math.abs(nav.y[n] - self.pos.y) < 1.0) this.idx++;
      else break;
    }
    // fell off the path (e.g. pushed off a ramp edge or pulled by a gravity well): replan from here
    if (this.idx < this.path.length && this.idx > 0 && this.offPathTimer <= 0) {
      const a = this.path[this.idx - 1], b = this.path[this.idx];
      const lo = Math.min(nav.y[a], nav.y[b]) - 1.3, hi = Math.max(nav.y[a], nav.y[b]) + 1.3;
      if (self.grounded && (self.pos.y < lo || self.pos.y > hi)) {
        this.offPathTimer = 1;
        if (this.goalNode >= 0 && this.plan(this.goalNode, now)) return this.update(dt, now, others);
      }
    }
    if (this.offPathTimer > 0) this.offPathTimer -= dt;
    let tx: number, tz: number;
    if (this.idx >= this.path.length) { tx = this.goal.x; tz = this.goal.z; }
    else { const n = this.path[this.idx]; tx = nav.x[n]; tz = nav.z[n]; }
    let dx = tx - self.pos.x, dz = tz - self.pos.z;
    let dl = Math.hypot(dx, dz);
    if (dl < 1e-4) { dx = 0; dz = 0; dl = 1; }
    dx /= dl; dz /= dl;

    // separation from nearby players so bots don't clump or block doorways
    for (const o of others) {
      if (o === self || !o.alive) continue;
      const ox = self.pos.x - o.pos.x, oz = self.pos.z - o.pos.z;
      const od = Math.hypot(ox, oz);
      if (od > 0.01 && od < 1.4 && Math.abs(o.pos.y - self.pos.y) < 1.5) {
        const w = (1.4 - od) / 1.4 * 0.8;
        dx += (ox / od) * w; dz += (oz / od) * w;
      }
    }

    // stuck recovery: sidestep
    if (this.sidestepTimer > 0) {
      this.sidestepTimer -= dt;
      const sx = -dz * this.sidestepDir, sz = dx * this.sidestepDir;
      dx = dx * 0.3 + sx; dz = dz * 0.3 + sz;
    }
    const l = Math.hypot(dx, dz) || 1;
    this.move.x = dx / l; this.move.z = dz / l;

    // stuck detection: compare progress over a window
    this.checkTimer -= dt;
    if (this.checkTimer <= 0) {
      this.checkTimer = 0.7;
      // horizontal progress only: jumping in place is not progress
      const moved = dist2D(self.pos, this.lastCheckPos);
      this.lastCheckPos.x = self.pos.x; this.lastCheckPos.y = self.pos.y; this.lastCheckPos.z = self.pos.z;
      if (moved < 0.9) this.onStuck(now);
      else {
        if (this.stuckLevel > 0) this.stats.recoveries++;
        this.stuckLevel = 0;
        if (this.stuckSince >= 0) this.stats.longestStuck = Math.max(this.stats.longestStuck, now - this.stuckSince);
        this.stuckSince = -1;
      }
    }
    if (this.repathTimer <= 0 && this.goalNode >= 0) this.plan(this.goalNode, now);
  }

  private onStuck(now: number) {
    this.stuckLevel++;
    this.stats.stuckEvents++;
    if (this.stuckSince < 0) this.stuckSince = now;
    switch (this.stuckLevel) {
      case 1: this.wantJump = true; break;
      case 2: this.sidestepTimer = 0.6; this.sidestepDir = this.rng.next() < 0.5 ? -1 : 1; this.wantJump = true; break;
      case 3: {
        // mark the waypoint we cannot reach and route around it
        const n = this.path[Math.min(this.idx, this.path.length - 1)];
        if (n !== undefined) this.blocked.set(n, now + 8);
        if (this.goalNode >= 0) this.plan(this.goalNode, now);
        this.sidestepTimer = 0.4; this.sidestepDir = -this.sidestepDir;
        break;
      }
      default:
        // give up on this goal; the brain will pick a different one
        this.lastNow = now;
        this.fail();
    }
  }

  get stuckLevelNow() { return this.stuckLevel; }
}
