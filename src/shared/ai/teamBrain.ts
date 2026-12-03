import { v3, type Vec3 } from '../math';
import type { GameEvent } from '../sim/types';

interface Sighting { id: number; pos: Vec3; time: number; reporter: number; health: number }

/**
 * Light-weight team coordination: shared (delayed) callouts, focus target,
 * flank slots and "teammate under fire" requests. Bots only ever share what a
 * teammate actually perceived - this is the AI equivalent of voice comms.
 */
export class TeamBrain {
  private sightings = new Map<number, Sighting>();
  private flankers = new Map<number, number>(); // bot id -> expiry time
  /** Teammate id -> { attacker id, time } for "help me" requests. */
  readonly underFire = new Map<number, { attacker: number; time: number }>();
  /** Enemy id -> number of team bots currently engaging it. */
  engaged = new Map<number, number>();
  private engagedNext = new Map<number, number>();
  focus = -1;

  constructor(readonly team: number) {}

  report(enemyId: number, pos: Vec3, time: number, reporter: number, health: number) {
    const s = this.sightings.get(enemyId);
    if (s && s.time >= time) return;
    this.sightings.set(enemyId, { id: enemyId, pos: v3(pos.x, pos.y, pos.z), time, reporter, health });
  }

  /** Sightings old enough to have been "called out" (delay simulates communication time). */
  *intel(now: number, delay: number, exclude: number): Iterable<Sighting> {
    for (const s of this.sightings.values()) {
      if (s.reporter === exclude) continue;
      if (now - s.time >= delay && now - s.time < delay + 4) yield s;
    }
  }

  forgetEnemy(id: number) { this.sightings.delete(id); this.engaged.delete(id); }

  observe(events: GameEvent[], teamOf: (id: number) => number | undefined, now: number) {
    for (const e of events) {
      if (e.t === 'hit' && teamOf(e.target) === this.team) this.underFire.set(e.target, { attacker: e.attacker, time: now });
      else if (e.t === 'kill') { if (teamOf(e.victim) !== this.team) this.forgetEnemy(e.victim); this.underFire.delete(e.victim); }
    }
    for (const [id, f] of this.underFire) if (now - f.time > 3) this.underFire.delete(id);
  }

  /** Called once per tick before bots think. */
  update(now: number) {
    this.engaged = this.engagedNext;
    this.engagedNext = new Map();
    // focus fire: the freshest, weakest sighting
    let best = -1, bestS = -Infinity;
    for (const s of this.sightings.values()) {
      if (now - s.time > 1.5) continue;
      const score = (100 - s.health) + (this.engaged.get(s.id) ?? 0) * 25;
      if (score > bestS) { bestS = score; best = s.id; }
    }
    this.focus = best;
    for (const [id, until] of this.flankers) if (until < now) this.flankers.delete(id);
  }

  markEngaging(enemyId: number) { this.engagedNext.set(enemyId, (this.engagedNext.get(enemyId) ?? 0) + 1); }

  /** Only a limited number of bots may flank at once, so somebody keeps the enemy pinned. */
  requestFlank(botId: number, now: number, maxFlankers: number): boolean {
    if (this.flankers.has(botId)) { this.flankers.set(botId, now + 12); return true; }
    if (this.flankers.size >= maxFlankers) return false;
    this.flankers.set(botId, now + 12);
    return true;
  }
  canFlank(botId: number, maxFlankers: number): boolean { return this.flankers.has(botId) || this.flankers.size < maxFlankers; }
  releaseFlank(botId: number) { this.flankers.delete(botId); }
  isFlanking(botId: number) { return this.flankers.has(botId); }
}
