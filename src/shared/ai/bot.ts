import { PLAYER, POWERS } from '../config';
import { crouchDrop, headYOf } from '../sim/movement';
import { canFuse, magSize, weaponIn, WEAPONS, type WeaponId } from '../loadout';
import {
  clamp, dist2D, dist3, pitchTo, pointSegDist2D, v3, worldToLocalMove, wrapAngle, yawTo, type Vec3,
} from '../math';
import type { CostFn } from '../nav/pathfinder';
import type { Rng } from '../rng';
import type { Game } from '../sim/game';
import { emptyInput, type InputCmd, type Player } from '../sim/types';
import type { MapKnowledge } from './mapKnowledge';
import { Navigator } from './navigator';
import { Perception, type EnemyMemory } from './perception';
import { DIFFICULTY, PERSONALITY, type DifficultyProfile, type PersonalityProfile } from './profiles';
import type { TeamBrain } from './teamBrain';

export type Goal = 'engage' | 'cover' | 'retreat' | 'flank' | 'investigate' | 'hold' | 'support' | 'roam' | 'resupply';

interface PendingAbility { kind: 'volt' | 'gravity' | 'storm' | 'mine'; point: Vec3; until: number }

/** Counters used by tests and the debug overlay. */
export interface BotStats {
  goals: Record<Goal, number>;
  goalTime: Record<Goal, number>;
  shotsWithoutLos: number;
  reloads: number;
  abilityAttempts: { volt: number; gravity: number; storm: number; dash: number; mend: number; mine: number; shroud: number };
  abilityBlockedByCooldown: number;
  reactionSamples: number[];
  flankAttempts: number;
  coverReached: number;
  retreats: number;
}

/** Metres the bot treats as each weapon's best distance (null = use personality). */
const IDEAL_RANGE: Record<WeaponId, number | null> = { vk7: null, rk9: 9, ls3: 32, bv12: 5, bx3: 24, hx2: 20, p4: 12, knife: 1.4 };
/** Bots do not waste shots beyond these distances. */
const EFFECTIVE_RANGE: Record<WeaponId, number> = { vk7: 75, rk9: 42, ls3: 140, bv12: 18, bx3: 110, hx2: 80, p4: 45, knife: 2.2 };

const GOALS: Goal[] = ['engage', 'cover', 'retreat', 'flank', 'investigate', 'hold', 'support', 'roam', 'resupply'];

/**
 * One bot's mind. Layers:
 *  - Perception (what it knows)        -> perception.ts
 *  - Decision (utility goal selection)  -> decide()
 *  - Navigation (paths, stuck recovery) -> navigator.ts
 *  - Combat (aim, fire, reload, powers) -> combat() / abilities()
 * Output is an InputCmd identical in shape to a human's.
 */
export class BotBrain {
  readonly perception: Perception;
  readonly nav: Navigator;
  readonly diff: DifficultyProfile;
  readonly pers: PersonalityProfile;
  readonly input: InputCmd = emptyInput();
  goal: Goal = 'roam';
  private goalSince = 0;
  target: EnemyMemory | null = null;
  private decisionTimer: number;
  private abilityTimer: number;
  private seq = 0;
  // aim state
  private aimErr = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0, timer: 0 };
  private acquiredAt = -99;
  private lastTargetId = -1;
  private aimHead = false;
  private burstLeft = 0;
  private burstPause = 0;
  private useAds = false;
  // movement state
  private strafeDir = 1;
  private strafeTimer = 0;
  private coverNode = -1;
  private peekNode = -1;
  private coverPhase: 'move' | 'hide' | 'peek' = 'move';
  private coverTimer = 0;
  private coverThreat = v3();
  private holdNode = -1;
  private roamNode = -1;
  private flankNode = -1;
  private retreatNode = -1;
  private pending: PendingAbility | null = null;
  private wantSlot = 0;
  private wasAlive = false;
  private lookYaw = 0;
  private lookPitch = 0;
  private unreachable = new Map<number, number>();
  private pressReload = false;
  private tmp = v3();
  private tmp2 = v3();
  stats: BotStats = {
    goals: Object.fromEntries(GOALS.map((g) => [g, 0])) as Record<Goal, number>,
    goalTime: Object.fromEntries(GOALS.map((g) => [g, 0])) as Record<Goal, number>,
    shotsWithoutLos: 0, reloads: 0, abilityAttempts: { volt: 0, gravity: 0, storm: 0, dash: 0, mend: 0, mine: 0, shroud: 0 },
    abilityBlockedByCooldown: 0, reactionSamples: [], flankAttempts: 0, coverReached: 0, retreats: 0,
  };

  constructor(readonly self: Player, private game: Game, private mk: MapKnowledge, private team: TeamBrain, private rng: Rng, phase: number) {
    this.diff = DIFFICULTY[self.difficulty];
    this.pers = PERSONALITY[self.personality];
    this.perception = new Perception(self, this.diff, rng, phase);
    this.nav = new Navigator(self, mk, rng);
    this.decisionTimer = phase * this.diff.decisionInterval;
    this.abilityTimer = phase * this.diff.abilityInterval;
    this.lookYaw = self.yaw;
  }

  // ====================================================================== main tick
  tick(dt: number): InputCmd {
    const self = this.self, game = this.game, now = game.time;
    const inp = this.input;
    inp.seq = ++this.seq;
    inp.fire = inp.jump = inp.reload = inp.volt = inp.gravity = inp.fuse = false;
    inp.moveX = inp.moveZ = 0; inp.sprint = false; inp.aim = false;

    if (!self.alive) {
      if (this.wasAlive) this.onDeath();
      this.wasAlive = false;
      inp.yaw = self.yaw; inp.pitch = self.pitch;
      return inp;
    }
    if (!this.wasAlive) this.onSpawn();
    this.wasAlive = true;

    if (game.mode.phase === 'warmup' || game.mode.phase === 'loadout') { this.nav.pause(); inp.yaw = self.yaw; inp.pitch = self.pitch; return inp; }

    const sensed = this.perception.update(game, dt);
    if (sensed) this.afterSense(now);
    this.stats.goalTime[this.goal] += dt;

    this.decisionTimer -= dt;
    const urgent = this.urgentRethink(now);
    if (this.decisionTimer <= 0 || urgent) {
      this.decisionTimer = this.diff.decisionInterval * (0.8 + 0.4 * this.rng.next());
      this.decide(now);
    }

    const move = this.tmp2; move.x = move.z = 0;
    this.executeGoal(dt, now, move);
    this.combat(dt, now, move);
    this.abilities(dt, now, move);

    // compose input
    const ml = Math.hypot(move.x, move.z);
    if (ml > 0.01) {
      const loc = worldToLocalMove(self.yaw, move.x / ml, move.z / ml, { right: 0, forward: 0 });
      inp.moveX = loc.right; inp.moveZ = loc.forward;
    }
    if (this.nav.wantJump) inp.jump = true;
    if (this.pressReload) { inp.reload = true; this.pressReload = false; }
    return inp;
  }

  private onSpawn() {
    this.wantSlot = 0;
    this.perception.reset();
    this.nav.stop();
    this.target = null;
    this.goal = 'roam';
    this.decisionTimer = 0.05 + this.rng.next() * 0.2;
    this.coverNode = this.holdNode = this.roamNode = this.flankNode = this.retreatNode = -1;
    this.pending = null;
    this.lookYaw = this.self.yaw; this.lookPitch = 0;
    this.input.yaw = this.self.yaw; this.input.pitch = 0;
  }

  private onDeath() {
    this.team.releaseFlank(this.self.id);
    this.mk.addDanger(this.self.team, this.self.pos, 1);
  }

  // ====================================================================== perception glue
  private afterSense(now: number) {
    const tw = this.diff.teamwork;
    for (const m of this.perception.memory.values()) {
      if (m.visible && tw > 0) this.team.report(m.id, m.pos, now, this.self.id, m.healthSeen);
    }
    if (tw > 0.05) {
      for (const s of this.team.intel(now, this.diff.calloutDelay, this.self.id)) {
        const e = this.game.get(s.id);
        if (e && e.alive) this.perception.receiveCallout(s.id, s.pos, s.time, now);
      }
    }
    this.selectTarget(now);
  }

  private selectTarget(now: number) {
    let best: EnemyMemory | null = null, bestS = -Infinity;
    const self = this.self;
    for (const m of this.perception.memory.values()) {
      const d = dist3(self.pos, m.pos);
      let s = 0;
      if (this.perception.reacted(m, now)) s += 100;
      else if (m.visible) s += 60;
      s += Math.max(0, 30 - (now - m.lastUpdate) * 6) * m.confidence;
      s -= d * 0.6;
      s += (100 - m.healthSeen) * 0.25;
      if (m.id === this.lastTargetId) s += 15; // stickiness: avoid flip-flopping
      if (m.id === this.team.focus) s += 20 * this.diff.teamwork;
      if (self.lastAttacker === m.id && now - self.lastDamageTime < 2) s += 25;
      // protect teammates under fire (support / defender care the most)
      for (const f of this.team.underFire.values()) if (f.attacker === m.id) s += 25 * this.pers.teamBias * this.diff.teamwork;
      if ((this.unreachable.get(m.id) ?? 0) > now && !m.visible) s -= 40;
      if (s > bestS) { bestS = s; best = m; }
    }
    if (best && best.id !== this.lastTargetId) {
      this.acquiredAt = now;
      this.lastTargetId = best.id;
      this.burstLeft = 0;
      if (best.visible) this.stats.reactionSamples.push(best.reaction);
    }
    this.target = best;
  }

  private urgentRethink(now: number): boolean {
    const t = this.target;
    if (t && this.perception.reacted(t, now) && (this.goal === 'roam' || this.goal === 'hold' || this.goal === 'investigate' || this.goal === 'resupply' || this.goal === 'support') && now - this.goalSince > 0.15) return true;
    if (this.perception.underFireUntil > now && now - this.goalSince > 1 && (this.goal === 'roam' || this.goal === 'investigate' || this.goal === 'resupply')) return true;
    if (this.nav.status === 'failed') return true;
    return false;
  }

  // ====================================================================== decision making (utility)
  private decide(now: number) {
    const self = this.self, d = this.diff, p = this.pers, game = this.game;
    const h = self.health / PLAYER.maxHealth;
    const t = this.target;
    const tReacted = !!t && this.perception.reacted(t, now);
    const tRecent = !!t && now - t.lastSeen < 1.5;
    let visibleThreats = 0;
    for (const m of this.perception.memory.values()) if (m.visible) visibleThreats++;
    const allies = game.players.filter((o) => o.team === self.team && o !== self && o.alive);
    const alliesNear = allies.filter((o) => dist3(o.pos, self.pos) < 16).length;
    const underFire = this.perception.underFireUntil > now;
    const w = self.weapon;
    const meleePrimary = WEAPONS[self.loadout.primary].melee;
    const magFrac = meleePrimary ? 1 : self.weapons[0].ammo / magSize(self.loadout, 0);
    // a knife never runs dry (Arsenal Run final stage has nothing else)
    const outOfAmmo = !meleePrimary && w.ammo === 0 && w.reserve === 0 && !this.game.activeWeapon(self).melee;
    const mode = game.mode;
    const myScore = mode.scores[self.team], theirScore = mode.scores[1 - self.team];
    const late = mode.timeLeft < 90;
    const urgency = late && myScore < theirScore ? 0.2 : 0;
    const protect = late && myScore > theirScore ? 0.15 : 0;
    const aggression = clamp(p.aggression + urgency - protect, 0, 1);
    const tDist = t ? dist3(self.pos, t.pos) : 99;

    const s: Record<Goal, number> = { engage: -1, cover: -1, retreat: -1, flank: -1, investigate: -1, hold: -1, support: -1, roam: 0.3, resupply: -1 };

    if (t && (tReacted || tRecent) && !outOfAmmo) {
      s.engage = 0.55 + 0.3 * aggression + 0.25 * (h - 0.5)
        + (t.healthSeen < 50 ? 0.15 : 0)
        - 0.15 * Math.max(0, visibleThreats - 1 - alliesNear)
        + (this.team.engaged.get(t.id) ?? 0) * 0.08 * d.teamwork;
      if (!tReacted) s.engage -= 0.15;
    }
    if (visibleThreats > 0 || underFire) {
      s.cover = d.coverUse * p.coverBias * (0.3 + 0.55 * (1 - h) + (underFire ? 0.25 : 0)
        + (w.reloadTimer > 0 || magFrac < 0.25 ? 0.35 : 0) + 0.1 * Math.max(0, visibleThreats - 1));
      if (this.goal === 'cover' && this.coverPhase !== 'move') s.cover += 0.1;
    }
    const rh = p.retreatHealth + 0.1;
    if (h < rh && (visibleThreats > 0 || underFire || (t && now - t.lastUpdate < 3))) {
      s.retreat = (0.55 + 0.6 * (1 - h / rh)) * (0.5 + 0.5 * d.coverUse);
    }
    if (outOfAmmo) s.retreat = Math.max(s.retreat, 0.9);
    if (t && !tReacted && d.flank > 0 && tDist > 12 && now - t.lastUpdate < d.memorySpan) {
      const pinned = (this.team.engaged.get(t.id) ?? 0) > 0 ? 0.2 : 0;
      s.flank = p.flankBias * d.flank * 0.75 + pinned * d.teamwork;
      if (this.goal !== 'flank' && !this.team.canFlank(self.id, allies.length >= 3 ? 2 : 1)) s.flank = -1;
    }
    if (t && !tReacted) {
      s.investigate = (0.4 + 0.25 * aggression + urgency) * Math.max(0.3, t.confidence);
      if ((this.unreachable.get(t.id) ?? 0) > now) s.investigate -= 0.3;
    }
    if (!tReacted) s.hold = p.holdBias * 0.6 + protect + (visibleThreats === 0 ? 0.05 : 0);
    if (allies.length) {
      const anchor = this.pickAnchor(allies, now);
      const ad = anchor ? dist3(anchor.pos, self.pos) : 0;
      const anchorHurt = anchor && this.team.underFire.has(anchor.id) ? 0.3 : 0;
      s.support = p.teamBias * (ad > 9 ? 0.62 : 0.35) * (0.4 + 0.6 * d.teamwork) + anchorHurt * p.teamBias;
      // regroup when outnumbered (good teamwork)
      if (visibleThreats > alliesNear + 1) s.support += 0.2 * d.teamwork;
    }
    const resFrac = meleePrimary ? 1 : self.weapons[0].reserve / WEAPONS[self.loadout.primary].reserveAmmo;
    if (resFrac < 0.33 && !tReacted) s.resupply = 0.45 + (resFrac < 0.17 ? 0.3 : 0) + (magFrac < 0.33 ? 0.2 : 0);

    s[this.goal] += 0.12; // hysteresis
    let best: Goal = 'roam', bestS = -Infinity;
    for (const g of GOALS) {
      if (s[g] < 0) continue;
      const v = s[g] + (this.rng.next() - 0.5) * d.decisionNoise;
      if (v > bestS) { bestS = v; best = g; }
    }
    if (best !== this.goal) this.setGoal(best, now);
  }

  private setGoal(g: Goal, now: number) {
    if (this.goal === 'flank') this.team.releaseFlank(this.self.id);
    this.goal = g;
    this.goalSince = now;
    this.stats.goals[g]++;
    if (g === 'cover') { this.coverNode = -1; this.coverPhase = 'move'; }
    if (g === 'retreat') { this.retreatNode = -1; this.stats.retreats++; }
    if (g === 'flank') {
      this.flankNode = -1; this.stats.flankAttempts++;
      const allies = this.game.players.filter((o) => o.team === this.self.team && o !== this.self).length;
      this.team.requestFlank(this.self.id, now, allies >= 3 ? 2 : 1);
    }
    if (g === 'hold') this.holdNode = -1;
    if (g === 'roam') this.roamNode = -1;
    this.nav.stop();
  }

  private pickAnchor(allies: Player[], _now: number): Player | null {
    let best: Player | null = null, bs = -Infinity;
    for (const a of allies) {
      let s = 0;
      if (a.controller === 'human') s += 30; // bots escort human teammates
      if (this.team.underFire.has(a.id)) s += 25;
      s += (100 - a.health) * 0.2;
      if (a.personality === 'assault') s += 10;
      s -= dist3(a.pos, this.self.pos) * 0.3;
      if (s > bs) { bs = s; best = a; }
    }
    return best;
  }

  // ====================================================================== goal execution (movement)
  private routeCost(flankFrom?: Vec3, flankTo?: Vec3): CostFn | undefined {
    const team = this.self.team, mk = this.mk, aw = this.diff.dangerAwareness * (0.5 + this.pers.coverBias * 0.5);
    const nav = mk.nav;
    if (!flankFrom && aw <= 0) return undefined;
    return (n) => {
      let c = aw > 0 ? Math.min(3, mk.dangerAt(team, n) * aw * 0.8) : 0;
      if (flankFrom && flankTo) {
        const dd = pointSegDist2D(nav.x[n], nav.z[n], flankFrom.x, flankFrom.z, flankTo.x, flankTo.z);
        if (dd < 9) c += (9 - dd) * 0.5;
      }
      return c;
    };
  }

  private executeGoal(dt: number, now: number, move: Vec3) {
    const self = this.self, nav = this.mk.nav, t = this.target;
    let sprint = false;
    switch (this.goal) {
      case 'engage': {
        if (!t) break;
        const d = dist3(self.pos, t.pos);
        const visible = this.perception.reacted(t, now);
        this.team.markEngaging(t.id);
        const pref = this.preferredRange();
        if (!visible || d > pref + 8) {
          // close the distance / re-acquire, carefully when not aggressive
          const ok = this.nav.goTo(t.pos, now, this.routeCost(), Math.min(pref * 0.6, 6));
          if (!ok) this.unreachable.set(t.id, now + 3);
          this.nav.update(dt, now, this.game.players);
          move.x = this.nav.move.x; move.z = this.nav.move.z;
          sprint = !visible && this.pers.aggression > 0.6 && d > 15;
        } else {
          this.nav.stop();
          // combat movement: strafe, adjust range
          this.strafeTimer -= dt;
          if (this.strafeTimer <= 0) {
            this.strafeDir = this.rng.next() < 0.5 ? -1 : 1;
            this.strafeTimer = 0.35 + this.rng.next() * (1.4 - this.diff.strafe);
            if (this.rng.next() > this.diff.strafe) this.strafeDir = 0; // weaker bots stand still more
          }
          const dx = t.pos.x - self.pos.x, dz = t.pos.z - self.pos.z, l = Math.hypot(dx, dz) || 1;
          const fx = dx / l, fz = dz / l;
          let ax = -fz * this.strafeDir, az = fx * this.strafeDir;
          const rangeErr = d - pref;
          const approach = clamp(rangeErr / 8, -1, 1) * (rangeErr > 0 ? 0.6 + this.pers.aggression * 0.4 : 1 - this.pers.aggression * 0.6);
          ax += fx * approach; az += fz * approach;
          // never strafe off a ledge or into a wall: probe the nav grid
          if (!this.groundAhead(ax, az)) { this.strafeDir = -this.strafeDir; ax = -ax; az = -az; if (!this.groundAhead(ax, az)) { ax = az = 0; } }
          move.x = ax; move.z = az;
          if (this.diff.strafe > 0.85 && this.rng.next() < 0.004) this.input.jump = true;
        }
        break;
      }
      case 'cover': {
        const threat = t ? t.pos : this.perception.lastDamageDir
          ? v3(self.pos.x + this.perception.lastDamageDir.x * 15, self.pos.y, self.pos.z + this.perception.lastDamageDir.z * 15)
          : null;
        if (!threat) { this.decisionTimer = 0; break; }
        if (this.coverNode < 0 || dist3(threat, this.coverThreat) > 8) {
          const c = this.mk.findCover(self.pos, threat, 14, this.diff.coverUse > 0.7 ? 16 : 8);
          this.coverThreat.x = threat.x; this.coverThreat.y = threat.y; this.coverThreat.z = threat.z;
          if (!c) { this.decisionTimer = 0; this.goal = 'engage'; break; }
          this.coverNode = c.cover; this.peekNode = c.peek; this.coverPhase = 'move';
          this.nav.goToNode(this.coverNode, now, this.routeCost(), 0.6, true);
        }
        if (this.coverPhase === 'move') {
          this.nav.update(dt, now, this.game.players);
          move.x = this.nav.move.x; move.z = this.nav.move.z;
          sprint = !(t && this.perception.reacted(t, now));
          if (this.nav.status === 'arrived') { this.coverPhase = 'hide'; this.coverTimer = 1.2 + this.rng.next() * 2 * this.pers.coverBias; this.stats.coverReached++; }
          if (this.nav.status === 'failed') { this.coverNode = -1; this.decisionTimer = 0; }
        } else if (this.coverPhase === 'hide') {
          this.coverTimer -= dt;
          if (self.weapon.ammo < magSize(self.loadout, self.slot) * 0.6 && self.weapon.reloadTimer <= 0 && self.weapon.reserve > 0) this.pressReload = true;
          const ready = self.weapon.reloadTimer <= 0 && self.health > 55;
          if (this.coverTimer <= 0 && ready) { this.coverPhase = 'peek'; this.coverTimer = 1.5 + this.rng.next(); this.nav.goToNode(this.peekNode, now, undefined, 0.5, true); }
        } else {
          this.nav.update(dt, now, this.game.players);
          move.x = this.nav.move.x; move.z = this.nav.move.z;
          this.coverTimer -= dt;
          if (this.perception.damageTaken > 30 || self.health < 45) {
            this.perception.damageTaken = 0;
            this.coverPhase = 'move';
            this.nav.goToNode(this.coverNode, now, undefined, 0.6, true);
          } else if (this.coverTimer <= 0 && !(t && this.perception.reacted(t, now))) {
            this.decisionTimer = 0; // peeked, nothing there: rethink
          }
        }
        break;
      }
      case 'retreat': {
        if (this.retreatNode < 0 || this.nav.status === 'failed') {
          const threats: Vec3[] = [];
          for (const m of this.perception.memory.values()) threats.push(m.pos);
          threats.sort((a, b) => dist3(a, self.pos) - dist3(b, self.pos));
          const friends = this.game.players.filter((o) => o.team === self.team && o !== self && o.alive).map((o) => o.pos);
          this.retreatNode = this.mk.findRetreat(self.pos, threats, friends, this.rng);
          if (this.retreatNode < 0) { this.goal = 'cover'; this.coverNode = -1; break; }
          this.nav.goToNode(this.retreatNode, now, this.routeCost(), 1, true);
        }
        this.nav.update(dt, now, this.game.players);
        move.x = this.nav.move.x; move.z = this.nav.move.z;
        sprint = true;
        if (this.nav.status === 'arrived' && self.weapon.ammo < magSize(self.loadout, self.slot) && self.weapon.reserve > 0 && self.weapon.reloadTimer <= 0) this.pressReload = true;
        break;
      }
      case 'flank': {
        if (!t) { this.decisionTimer = 0; break; }
        if (this.flankNode < 0 || this.nav.status === 'failed') {
          this.flankNode = this.pickFlankNode(t.pos);
          if (this.flankNode < 0) { this.team.releaseFlank(self.id); this.goal = 'investigate'; break; }
          this.nav.goToNode(this.flankNode, now, this.routeCost(self.pos, t.pos), 1.5, true);
        }
        this.nav.update(dt, now, this.game.players);
        move.x = this.nav.move.x; move.z = this.nav.move.z;
        sprint = dist3(self.pos, t.pos) > 14;
        if (this.nav.status === 'arrived') { this.team.releaseFlank(self.id); this.goal = 'investigate'; this.goalSince = now; }
        break;
      }
      case 'investigate': {
        if (!t) { this.decisionTimer = 0; break; }
        const ok = this.nav.goTo(t.pos, now, this.routeCost(), 2);
        if (!ok) { this.unreachable.set(t.id, now + 4); this.decisionTimer = 0; break; }
        this.nav.update(dt, now, this.game.players);
        move.x = this.nav.move.x; move.z = this.nav.move.z;
        sprint = dist3(self.pos, t.pos) > 20 && this.pers.aggression > 0.4;
        if (this.nav.status === 'arrived' && !t.visible) {
          // nothing here: the information is stale
          this.perception.forget(t.id);
          this.target = null;
          this.decisionTimer = 0;
        }
        break;
      }
      case 'hold': {
        if (this.holdNode < 0) this.holdNode = this.pickHoldNode();
        if (this.holdNode < 0) { this.goal = 'roam'; break; }
        if (this.nav.status === 'failed') { this.holdNode = this.pickHoldNode(); this.nav.stop(); }
        if (this.nav.status !== 'arrived') {
          if (this.nav.status !== 'moving') this.nav.goToNode(this.holdNode, now, this.routeCost(), 1.2);
          this.nav.update(dt, now, this.game.players);
          move.x = this.nav.move.x; move.z = this.nav.move.z;
          sprint = true;
        } else if (dist2D(self.pos, { x: nav.x[this.holdNode], y: 0, z: nav.z[this.holdNode] }) > 3) {
          this.nav.stop();
        }
        if (now - this.goalSince > 25 + this.rng.next() * 10) { // rotate positions so we are not predictable
          this.holdNode = this.pickHoldNode(); this.goalSince = now; this.nav.stop();
        }
        break;
      }
      case 'support': {
        const allies = this.game.players.filter((o) => o.team === self.team && o !== self && o.alive);
        const a = this.pickAnchor(allies, now);
        if (!a) { this.decisionTimer = 0; break; }
        const d = dist3(a.pos, self.pos);
        if (d > 5.5) {
          this.nav.goTo(a.pos, now, this.routeCost(), 4);
          this.nav.update(dt, now, this.game.players);
          move.x = this.nav.move.x; move.z = this.nav.move.z;
          sprint = d > 12;
        } else this.nav.stop();
        break;
      }
      case 'roam': {
        if (this.roamNode < 0 || this.nav.status === 'arrived' || this.nav.status === 'failed') {
          this.roamNode = this.pickRoamNode();
          if (this.roamNode >= 0) this.nav.goToNode(this.roamNode, now, this.routeCost(), 2, true);
        }
        this.nav.update(dt, now, this.game.players);
        move.x = this.nav.move.x; move.z = this.nav.move.z;
        sprint = this.pers.aggression > 0.4 || this.diff.dangerAwareness < 0.5;
        break;
      }
      case 'resupply': {
        let best = -1, bd = Infinity;
        for (const n of this.mk.ammoNodes) { const d = Math.hypot(nav.x[n] - self.pos.x, nav.z[n] - self.pos.z); if (d < bd) { bd = d; best = n; } }
        if (best < 0) { this.decisionTimer = 0; break; }
        if (this.nav.status !== 'moving' && this.nav.status !== 'arrived') this.nav.goToNode(best, now, this.routeCost(), 0.8);
        this.nav.update(dt, now, this.game.players);
        move.x = this.nav.move.x; move.z = this.nav.move.z;
        sprint = true;
        if (this.nav.status === 'arrived' || self.weapons[0].reserve >= WEAPONS[self.loadout.primary].reserveAmmo * 0.6) this.decisionTimer = 0;
        break;
      }
    }
    this.input.sprint = sprint;
  }

  private groundAhead(dx: number, dz: number): boolean {
    const l = Math.hypot(dx, dz);
    if (l < 0.01) return true;
    const self = this.self;
    const x = self.pos.x + (dx / l) * 1.2, z = self.pos.z + (dz / l) * 1.2;
    return this.mk.nav.nodeAt(x, z, self.pos.y, 0.7) >= 0;
  }

  private pickFlankNode(target: Vec3): number {
    const self = this.self, nav = this.mk.nav;
    const dx = target.x - self.pos.x, dz = target.z - self.pos.z, l = Math.hypot(dx, dz) || 1;
    const fx = dx / l, fz = dz / l;
    // candidate points to the side of / behind the target, relative to our approach
    const cands: number[] = [];
    for (const side of [1, -1]) {
      for (const [lat, back] of [[10, 2], [8, 6], [12, -2]]) {
        const px = target.x + -fz * side * lat + fx * back, pz = target.z + fx * side * lat + fz * back;
        const n = nav.nearest(v3(px, target.y, pz), 3);
        if (n >= 0) cands.push(n);
      }
    }
    // also consider the map's authored flank routes
    for (const n of this.mk.flankNodes[self.team]) cands.push(n);
    let best = -1, bs = -Infinity;
    for (const n of cands) {
      const toT = Math.hypot(nav.x[n] - target.x, nav.z[n] - target.z);
      if (toT < 4 || toT > 22) continue;
      // angle between our approach and the flank approach - bigger is better
      const ax = target.x - nav.x[n], az = target.z - nav.z[n];
      const cos = (ax * fx + az * fz) / (Math.hypot(ax, az) || 1);
      const s = (1 - cos) * 10 - toT * 0.2 - this.mk.dangerAt(self.team, n) * 2 + this.rng.next();
      if (s > bs) { bs = s; best = n; }
    }
    return best;
  }

  private pickHoldNode(): number {
    const team = this.self.team, mk = this.mk;
    const pool = this.pers.highGround > 0.5 && this.rng.next() < this.pers.highGround
      ? mk.overwatchNodes[team] : mk.holdNodes[team];
    const list = pool.length ? pool : mk.holdNodes[team];
    if (!list.length) return -1;
    // avoid recently dangerous spots, prefer nearer ones a bit
    let best = -1, bs = -Infinity;
    for (const n of list) {
      const s = -mk.dangerAt(team, n) * 3 - Math.hypot(mk.nav.x[n] - this.self.pos.x, mk.nav.z[n] - this.self.pos.z) * 0.03 + this.rng.next() * 1.5;
      if (s > bs) { bs = s; best = n; }
    }
    return best;
  }

  private pickRoamNode(): number {
    const mk = this.mk, team = this.self.team;
    const weights: { id: string; w: number }[] = [];
    for (const z of mk.zones) {
      let w = z.importance;
      if (z.kind === 'base') w = z.team === team ? 0.02 : 0.12 * this.pers.aggression;
      if (z.kind === 'lane') w *= 0.6 + this.pers.flankBias;
      if (z.kind === 'high') w *= 0.5 + this.pers.highGround;
      if (z.kind === 'center') w *= 0.6 + this.pers.aggression * 0.6;
      // avoid repeatedly dangerous routes
      const nodes = mk.zoneNodes.get(z.id);
      if (nodes && nodes.length) w /= 1 + mk.dangerAt(team, nodes[nodes.length >> 1]) * this.diff.dangerAwareness;
      weights.push({ id: z.id, w: Math.max(0.01, w) });
    }
    let total = 0; for (const x of weights) total += x.w;
    let r = this.rng.next() * total;
    for (const x of weights) { r -= x.w; if (r <= 0) return mk.randomNodeInZone(x.id, this.rng); }
    return mk.randomNodeInZone(weights[0].id, this.rng);
  }

  // ====================================================================== combat: look, aim, fire, reload
  private combat(dt: number, now: number, move: Vec3) {
    const self = this.self, d = this.diff, inp = this.input;
    const eye = v3(self.pos.x, self.pos.y + PLAYER.eyeHeight, self.pos.z);
    const t = this.target;
    const engaged = !!t && this.perception.reacted(t, now);
    let aimPoint: Vec3 | null = null;
    let precise = false;

    if (this.pending) {
      aimPoint = this.pending.point; precise = true;
    } else if (engaged && t) {
      const p = this.perception.predicted(t, now, d.tracking, this.tmp);
      const tp = this.game.get(t.id); // aim at where the target's head / chest actually is (lower when crouched)
      aimPoint = v3(p.x, p.y + (this.aimHead ? headYOf(tp ?? {}) : 1.15 - crouchDrop(tp ?? {})), p.z);
      precise = true;
    } else if (t && now - t.lastUpdate < 2.5) {
      aimPoint = v3(t.pos.x, t.pos.y + 1.3, t.pos.z); // pre-aim where the enemy was
    } else if (this.goal === 'hold' && this.holdNode >= 0 && this.nav.status === 'arrived') {
      // watch the enemy side of the map
      const face = this.self.team === 0 ? Math.PI : 0;
      this.lookYaw = face + Math.sin(now * 0.4 + self.id) * 0.6; this.lookPitch = 0;
    } else if (Math.hypot(move.x, move.z) > 0.1) {
      this.lookYaw = Math.atan2(-move.x, -move.z); this.lookPitch = 0;
    } else if (this.perception.lastDamageDir && this.perception.underFireUntil > now) {
      this.lookYaw = Math.atan2(-this.perception.lastDamageDir.x, -this.perception.lastDamageDir.z);
    }

    let wantYaw = this.lookYaw, wantPitch = this.lookPitch;
    if (aimPoint) {
      wantYaw = yawTo(eye.x, eye.z, aimPoint.x, aimPoint.z);
      wantPitch = pitchTo(eye, aimPoint);
    }

    // aim error model: settles over time, grows with movement and incoming damage
    let errDeg = 0;
    if (precise) {
      const since = now - this.acquiredAt;
      const selfMoving = Math.hypot(self.vel.x, self.vel.z) / PLAYER.walkSpeed;
      const tLat = t ? Math.hypot(t.vel.x, t.vel.z) / PLAYER.walkSpeed : 0;
      const dist = aimPoint ? dist3(eye, aimPoint) : 10;
      errDeg = d.aimErrorDeg * (1 + selfMoving * 0.5 + tLat * 0.6 * (1 - d.tracking))
        + d.flickErrorDeg * Math.exp(-since / d.aimSettle)
        + Math.min(4, this.perception.damageTaken / 25);
      errDeg *= 1 + Math.max(0, dist - 30) / 60;
    }
    const ae = this.aimErr;
    ae.timer -= dt;
    if (ae.timer <= 0) {
      ae.timer = 0.18 + this.rng.next() * 0.15;
      const r = (errDeg * Math.PI) / 180;
      ae.tYaw = this.rng.gauss() * r; ae.tPitch = this.rng.gauss() * r * 0.6;
    }
    const k = Math.min(1, dt * 7);
    ae.yaw += (ae.tYaw - ae.yaw) * k; ae.pitch += (ae.tPitch - ae.pitch) * k;
    const goalYaw = wantYaw + (precise ? ae.yaw : 0);
    const goalPitch = wantPitch + (precise ? ae.pitch : 0);

    // human-like turning: proportional with a maximum turn rate
    const dy = wrapAngle(goalYaw - inp.yaw), dp = goalPitch - inp.pitch;
    const maxStep = d.turnSpeed * dt;
    const gain = Math.min(1, dt * (precise ? 16 : 8));
    inp.yaw = wrapAngle(inp.yaw + clamp(dy * gain + Math.sign(dy) * Math.min(Math.abs(dy), maxStep * 0.15), -maxStep, maxStep));
    inp.pitch = clamp(inp.pitch + clamp(dp * gain, -maxStep, maxStep), -1.4, 1.4);

    this.chooseSlot(engaged, t, eye);
    inp.slot = this.wantSlot;
    // reloading
    const w = self.weapon;
    if (!this.game.activeWeapon(self).melee && w.reloadTimer <= 0 && w.reserve > 0) {
      if (w.ammo === 0) { this.pressReload = true; this.stats.reloads++; }
      else if (!engaged && w.ammo < magSize(self.loadout, self.slot) * 0.4 && this.rng.next() < d.smartReload * dt * 3) { this.pressReload = true; this.stats.reloads++; }
    }

    // firing: only at a visible, reacted-to enemy, when the crosshair is where the bot believes the target is
    const melee = this.game.activeWeapon(self).melee;
    if (engaged && t && !this.pending && (w.ammo > 0 || melee) && w.reloadTimer <= 0 && aimPoint && this.perception.track(this.game, t)) {
      const dist = dist3(eye, aimPoint);
      const offYaw = Math.abs(wrapAngle(goalYaw - inp.yaw)), offPitch = Math.abs(goalPitch - inp.pitch);
      const tol = Math.atan(0.5 / Math.max(1, dist)) + 0.02;
      const W = this.game.activeWeapon(self);
      if (offYaw < tol && offPitch < tol * 1.3 && dist < Math.min(d.sightRange, EFFECTIVE_RANGE[W.id])) {
        if (this.burstPause > 0) this.burstPause -= dt;
        else {
          if (this.burstLeft <= 0) {
            const close = dist < 12;
            const base = W.semiAuto ? this.rng.range(1, W.pellets > 1 ? 1.4 : 2.6) : this.rng.range(d.burst[0], d.burst[1]);
            this.burstLeft = Math.max(1, Math.round(base * (W.semiAuto ? 1 : close ? 1.8 : dist > 30 ? 0.6 : 1)));
            this.aimHead = this.rng.next() < d.headshotBias;
            const adsChance = W.sight === 'scope' ? Math.min(1, d.aimDownSights * 2 + 0.2) : d.aimDownSights;
            this.useAds = dist > (W.sight === 'scope' ? 10 : 16) && this.rng.next() < adsChance;
          }
          // semi-automatic weapons: release the trigger between shots, exactly like a player must
          inp.fire = !(W.semiAuto && self.weapon.latched);
          // fairness audit: record if the bot ever fires without a clear line
          if (inp.fire && self.weapon.fireTimer <= 0) {
            const tgt = this.game.get(t.id);
            if (tgt && !this.game.world.segmentClear(eye, v3(tgt.pos.x, tgt.pos.y + 1.0, tgt.pos.z)) &&
                !this.game.world.segmentClear(eye, v3(tgt.pos.x, tgt.pos.y + headYOf(tgt), tgt.pos.z))) this.stats.shotsWithoutLos++;
            this.burstLeft--;
            if (this.burstLeft <= 0) this.burstPause = this.rng.range(d.burstPause[0], d.burstPause[1]);
          }
        }
      }
      inp.aim = this.useAds;
    }
    if (inp.fire || inp.aim) inp.sprint = false;
  }

  // ====================================================================== powers
  private abilities(dt: number, now: number, move: Vec3) {
    const self = this.self, d = this.diff, inp = this.input, pw = self.powers;
    if (this.pending) {
      const p = this.pending;
      const eye = v3(self.pos.x, self.pos.y + PLAYER.eyeHeight, self.pos.z);
      const wy = yawTo(eye.x, eye.z, p.point.x, p.point.z), wp = pitchTo(eye, p.point);
      const off = Math.abs(wrapAngle(wy - inp.yaw)) + Math.abs(wp - inp.pitch);
      if (off < 0.05 + (1 - d.abilitySkill) * 0.05) {
        if (pw.disruptedFor > 0 || ((p.kind === 'volt' || p.kind === 'mine') && pw.voltCd > 0) || (p.kind === 'gravity' && pw.gravityCd > 0) ||
            (p.kind === 'storm' && (pw.voltCd > 0 || pw.gravityCd > 0))) {
          this.stats.abilityBlockedByCooldown++;
        } else {
          if (p.kind === 'volt' || p.kind === 'mine') inp.volt = true; else if (p.kind === 'gravity') inp.gravity = true; else inp.fuse = true;
          this.stats.abilityAttempts[p.kind]++;
        }
        this.pending = null;
      } else if (now > p.until) this.pending = null;
      return;
    }
    this.abilityTimer -= dt;
    if (this.abilityTimer > 0) return;
    this.abilityTimer = d.abilityInterval * (0.8 + this.rng.next() * 0.4);
    if (pw.disruptedFor > 0 || !this.game.mode.live) return;
    if (this.rng.next() > 0.35 + 0.65 * d.abilitySkill) return; // weaker bots simply forget

    if (this.supportAbilities(now, move)) return;

    const eye = v3(self.pos.x, self.pos.y + PLAYER.eyeHeight, self.pos.z);
    const fresh: EnemyMemory[] = [];
    for (const m of this.perception.memory.values()) {
      if ((this.perception.reacted(m, now) || (now - m.lastSeen < 0.6 && m.source === 'sight')) && dist3(m.pos, self.pos) > 3.5) fresh.push(m);
    }
    if (!fresh.length) return;
    const L = self.loadout;
    const voltReady = L.q === 'volt' && pw.voltCd <= 0, gravReady = L.e === 'gravity' && pw.gravityCd <= 0;
    const cluster = (c: Vec3, r: number) => fresh.filter((m) => dist3(m.pos, c) <= r).length;
    const minCluster = d.abilitySkill < 0.4 ? 3 : 2;

    // --- STORM WELL: both ready and a group is in reach
    if (voltReady && gravReady && canFuse(L)) {
      let best: EnemyMemory | null = null, bc = 0;
      for (const m of fresh) { const c = cluster(m.pos, POWERS.stormWell.fieldRadius * 0.8); if (c > bc) { bc = c; best = m; } }
      if (best && bc >= minCluster && dist3(best.pos, self.pos) < 26) {
        const pt = this.groupCentre(fresh, best.pos, POWERS.stormWell.fieldRadius * 0.8);
        if (this.leadAndQueue('storm', pt, POWERS.stormWell.speed, eye, now, 0.4)) return;
      }
    }
    // --- GRAVITY: pull a group together
    if (gravReady) {
      let best: EnemyMemory | null = null, bc = 0;
      for (const m of fresh) { const c = cluster(m.pos, 5.5); if (c > bc) { bc = c; best = m; } }
      // hold it if VOLT is nearly back: the fusion is worth more against a group
      const saveForFusion = canFuse(L) && d.abilitySkill >= 0.75 && pw.voltCd > 0 && pw.voltCd < 2.5;
      if (best && bc >= minCluster && !saveForFusion && dist3(best.pos, self.pos) < 24) {
        const pt = this.groupCentre(fresh, best.pos, 5.5);
        if (this.leadAndQueue('gravity', pt, POWERS.gravity.speed, eye, now, 0.4)) return;
      }
    }
    // --- VOLT: finish / punish a vulnerable target, or open a fight
    if (voltReady && this.target && this.perception.reacted(this.target, now)) {
      const t = this.target;
      const dist = dist3(t.pos, self.pos);
      if (dist < 30) {
        const groupNear = cluster(t.pos, 6.5);
        const saveForFusion = gravReady && groupNear >= 2 && d.abilitySkill >= 0.75;
        const tof = dist / POWERS.volt.speed;
        const lateral = Math.hypot(t.vel.x, t.vel.z) * tof * (1 - d.abilitySkill * 0.8);
        const likelyHit = lateral < 1.4 || dist < 10;
        const vulnerable = t.healthSeen <= 42 || t.reloadingSeen;
        const opener = t.healthSeen >= 90 && self.health >= 80 && this.rng.next() < this.pers.abilityAggro * 0.6;
        const inField = this.game.fields.some((f) => f.team === self.team && dist3(f.pos, t.pos) < f.radius);
        if (!saveForFusion && likelyHit && (vulnerable || opener || inField)) {
          const pt = v3(t.pos.x, t.pos.y + 1.1, t.pos.z);
          this.leadAndQueue('volt', pt, POWERS.volt.speed, eye, now, 0.35, t);
        }
      }
    }
  }

  /** Fighting distance: personality preference pulled toward what the weapon is good at. */
  private preferredRange(): number {
    const held = weaponIn(this.self.loadout, this.self.slot);
    const ideal = IDEAL_RANGE[held];
    // a knife-only bot (Arsenal Run final stage) has to commit to melee range
    if (held === 'knife' && this.self.loadout.primary === 'knife') return ideal!;
    return ideal === null ? this.pers.preferredRange : this.pers.preferredRange * 0.35 + ideal * 0.65;
  }

  /**
   * PHASE DASH and MEND. These are pressed on the Q / E slot in the same tick as the
   * movement input, so a dash goes wherever the bot is currently moving.
   */
  private supportAbilities(now: number, move: Vec3): boolean {
    const self = this.self, pw = self.powers, L = self.loadout, inp = this.input, d = this.diff;
    if (L.e === 'mend' && pw.gravityCd <= 0) {
      const hurtAlly = this.game.players.some((o) => o !== self && o.alive && o.team === self.team &&
        o.health < 55 && dist3(o.pos, self.pos) < POWERS.mend.radius * 0.9);
      if (self.health < 55 || (hurtAlly && self.health < 95) || (hurtAlly && this.rng.next() < d.teamwork)) {
        inp.gravity = true; this.stats.abilityAttempts.mend++; return true;
      }
    }
    if (L.e === 'shroud' && pw.gravityCd <= 0 && pw.cloakFor <= 0) {
      const underFire = this.perception.underFireUntil > now;
      const sneaking = this.goal === 'flank' && this.nav.status === 'moving';
      const escaping = (this.goal === 'retreat' || this.goal === 'cover') && underFire;
      if ((sneaking && this.rng.next() < 0.5) || escaping) { inp.gravity = true; this.stats.abilityAttempts.shroud++; return true; }
    }
    if (L.q === 'mine' && pw.voltCd <= 0) {
      const eye = v3(self.pos.x, self.pos.y + PLAYER.eyeHeight, self.pos.z);
      const underFire = this.perception.underFireUntil > now;
      if (this.goal === 'retreat' && underFire) {
        // drop it just ahead along our escape path to punish a chaser
        const fx = -Math.sin(self.yaw), fz = -Math.cos(self.yaw);
        if (this.leadAndQueue('mine', v3(self.pos.x + fx * 2, self.pos.y, self.pos.z + fz * 2), POWERS.mine.speed, eye, now, 0.4, undefined, true)) return true;
      } else if ((this.goal === 'hold' || this.goal === 'cover') && this.nav.status === 'arrived' && !(this.target && this.perception.reacted(this.target, now))) {
        // cover the approach the bot is watching
        const fx = -Math.sin(self.yaw), fz = -Math.cos(self.yaw);
        const node = this.mk.nav.nearest(v3(self.pos.x + fx * 6, self.pos.y, self.pos.z + fz * 6));
        if (node >= 0) {
          const pt = v3(this.mk.nav.x[node], this.mk.nav.y[node], this.mk.nav.z[node]);
          if (Math.abs(pt.y - self.pos.y) < 1.5 && this.leadAndQueue('mine', pt, POWERS.mine.speed, eye, now, 0.5)) return true;
        }
      }
    }
    if (L.q === 'dash' && pw.voltCd <= 0 && Math.hypot(move.x, move.z) > 0.5) {
      const underFire = this.perception.underFireUntil > now;
      const t = this.target;
      const dist = t ? dist3(t.pos, self.pos) : 99;
      const escape = (this.goal === 'retreat' || this.goal === 'cover') && underFire;
      const evade = this.goal === 'engage' && underFire && self.health < 50;
      const close = this.goal === 'engage' && !!t && dist > this.preferredRange() + 4 && dist < 26 && this.pers.aggression > 0.45;
      if (escape || evade || close) { inp.volt = true; this.stats.abilityAttempts.dash++; return true; }
    }
    return false;
  }

  private groupCentre(fresh: EnemyMemory[], around: Vec3, r: number): Vec3 {
    let x = 0, y = 0, z = 0, n = 0;
    for (const m of fresh) if (dist3(m.pos, around) <= r) { x += m.pos.x; y += m.pos.y; z += m.pos.z; n++; }
    return v3(x / n, y / n + 0.4, z / n);
  }

  /**
   * Weapon choice: swap to the secondary when the primary runs dry mid-fight (faster than
   * reloading), pull the knife at point-blank range, and go back to the primary when safe.
   */
  private chooseSlot(engaged: boolean, t: EnemyMemory | null, eye: Vec3) {
    const self = this.self, L = self.loadout, d = this.diff;
    const sec = WEAPONS[L.secondary];
    const prim = self.weapons[0], second = self.weapons[1];
    const dist = t ? dist3(t.pos, eye) : 99;
    if (this.wantSlot === 0) {
      if (!engaged) return;
      if (sec.melee) {
        if (dist < 2.2 && (prim.ammo === 0 || prim.reloadTimer > 0.6 || this.pers.aggression > 0.8)) this.wantSlot = 1;
      } else if ((prim.ammo === 0 || prim.reloadTimer > 0.8) && second.ammo > 0 && dist < EFFECTIVE_RANGE[sec.id] && this.rng.next() < 0.3 + d.smartReload * 0.7) {
        this.wantSlot = 1;
      }
    } else {
      const backup = sec.melee ? dist > 4 : second.ammo === 0 && second.reserve === 0;
      if (!engaged || backup || (!sec.melee && second.ammo === 0 && prim.ammo > 0)) this.wantSlot = 0;
    }
  }

  /** Lead the target, verify the throw lane is open, then queue the ability. */
  private leadAndQueue(kind: PendingAbility['kind'], pt: Vec3, speed: number, eye: Vec3, now: number, window: number, t?: EnemyMemory, skipLane = false): boolean {
    const dist = dist3(eye, pt);
    if (skipLane) { this.pending = { kind, point: pt, until: now + window }; return true; }
    if (t) {
      const tof = dist / speed;
      pt.x += t.vel.x * tof * this.diff.abilitySkill;
      pt.z += t.vel.z * tof * this.diff.abilitySkill;
    }
    // avoid wasting the ability into a wall right in front of us
    const dir = v3((pt.x - eye.x) / dist, (pt.y - eye.y) / dist, (pt.z - eye.z) / dist);
    const free = this.game.world.raycast(eye, dir, dist);
    if (free < dist * 0.75) return false;
    this.pending = { kind, point: pt, until: now + window + (1 - this.diff.abilitySkill) * 0.3 };
    return true;
  }
}
