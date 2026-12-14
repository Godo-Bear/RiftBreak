import { PLAYER } from '../config';
import { headYOf } from '../sim/movement';
import { v3, wrapAngle, yawTo, type Vec3 } from '../math';
import type { Rng } from '../rng';
import type { Game } from '../sim/game';
import type { GameEvent, Player } from '../sim/types';
import type { DifficultyProfile } from './profiles';

/** What a bot believes about one enemy. Never updated from hidden information. */
export interface EnemyMemory {
  id: number;
  /** Last believed position (exact when seen, approximate when heard / called out). */
  pos: Vec3;
  vel: Vec3;
  /** Time the enemy was last directly seen; -Infinity if never. */
  lastSeen: number;
  /** Time of the last update from any source. */
  lastUpdate: number;
  visible: boolean;
  /** Time the current continuous sighting started. */
  visibleSince: number;
  /** Seconds of sighting required before reacting (rolled per sighting). */
  reaction: number;
  source: 'sight' | 'sound' | 'damage' | 'callout';
  /** 0..1 how reliable `pos` is. */
  confidence: number;
  /** Health as observed (humans can see when they hit someone). */
  healthSeen: number;
  reloadingSeen: boolean;
}

const SOUND_RANGE = { gunshot: 48, explosion: 32, footstep: 11 } as const;

/**
 * Bot senses: field of view, sight range, line-of-sight raycasts, hearing and memory.
 * Runs at the profile's perception interval, not every frame.
 */
export class Perception {
  memory = new Map<number, EnemyMemory>();
  underFireUntil = 0;
  lastDamageDir: Vec3 | null = null;
  damageTaken = 0; // decaying sum of recent damage
  private timer: number;
  private pending: GameEvent[] = [];
  raysCast = 0;

  constructor(private self: Player, private prof: DifficultyProfile, private rng: Rng, phase: number) {
    this.timer = phase * prof.perceptionInterval;
  }

  /** Queue this tick's events (sounds / hits) for the next perception pass. */
  observe(events: GameEvent[]) {
    for (const e of events) {
      if (e.t === 'sound' && e.team !== this.self.team) this.pending.push(e);
      else if (e.t === 'hit' && e.target === this.self.id) this.pending.push(e);
    }
    if (this.pending.length > 64) this.pending.splice(0, this.pending.length - 64);
  }

  update(game: Game, dt: number): boolean {
    this.damageTaken *= Math.exp(-dt / 2.5);
    this.timer -= dt;
    if (this.timer > 0) return false;
    this.timer += this.prof.perceptionInterval;
    this.sense(game);
    return true;
  }

  private sense(game: Game) {
    const self = this.self, now = game.time, prof = this.prof;
    const eye = v3(self.pos.x, self.pos.y + PLAYER.eyeHeight, self.pos.z);
    const halfFov = (prof.fovDeg * Math.PI) / 360;
    const tgt = v3();

    for (const e of game.players) {
      if (e.team === self.team) continue;
      let mem = this.memory.get(e.id);
      if (!e.alive) {
        if (mem && mem.visible) this.memory.delete(e.id); // saw it die
        else if (mem && now - mem.lastSeen < 0.5) this.memory.delete(e.id);
        continue;
      }
      const dx = e.pos.x - self.pos.x, dz = e.pos.z - self.pos.z, dy = e.pos.y - self.pos.y;
      const dist = Math.hypot(dx, dy, dz);
      let canSee = false;
      if (dist <= prof.sightRange && !game.concealed(e, dist)) {
        const ang = Math.abs(wrapAngle(yawTo(self.pos.x, self.pos.z, e.pos.x, e.pos.z) - self.yaw));
        const vert = Math.atan2(dy, Math.hypot(dx, dz));
        const inFov = (ang <= halfFov && Math.abs(vert) < 1.1) || dist < 2.5;
        if (inFov) {
          // two rays: head and chest; seeing either counts
          tgt.x = e.pos.x; tgt.y = e.pos.y + headYOf(e); tgt.z = e.pos.z;
          this.raysCast++;
          canSee = game.world.segmentClear(eye, tgt);
          if (!canSee) {
            tgt.y = e.pos.y + 1.0;
            this.raysCast++;
            canSee = game.world.segmentClear(eye, tgt);
          }
        }
      }
      if (canSee) {
        if (!mem) {
          mem = this.newMemory(e.id, now);
          this.memory.set(e.id, mem);
        }
        if (!mem.visible) {
          mem.visible = true;
          mem.visibleSince = now;
          // far targets take a little longer to notice; recently tracked ones are re-acquired faster
          const recent = now - mem.lastSeen < 1.5;
          mem.reaction = (recent ? 0.45 : 1) * this.rng.range(prof.reaction[0], prof.reaction[1]) * (1 + Math.max(0, dist - 20) / 80);
        }
        const dtSeen = now - mem.lastUpdate;
        if (mem.source === 'sight' && dtSeen > 0 && dtSeen < 0.6) {
          mem.vel.x = (e.pos.x - mem.pos.x) / dtSeen; mem.vel.y = 0; mem.vel.z = (e.pos.z - mem.pos.z) / dtSeen;
        } else { mem.vel.x = mem.vel.y = mem.vel.z = 0; }
        mem.pos.x = e.pos.x; mem.pos.y = e.pos.y; mem.pos.z = e.pos.z;
        mem.lastSeen = now; mem.lastUpdate = now; mem.source = 'sight'; mem.confidence = 1;
        mem.healthSeen = e.health; mem.reloadingSeen = e.weapon.reloadTimer > 0;
      } else if (mem) {
        mem.visible = false;
      }
    }

    // hearing and damage feedback
    for (const ev of this.pending) {
      if (ev.t === 'sound') {
        const range = SOUND_RANGE[ev.kind] * prof.hearing;
        const d = Math.hypot(ev.pos.x - self.pos.x, ev.pos.z - self.pos.z);
        if (d > range) continue;
        const src = game.get(ev.src);
        if (!src || !src.alive) continue;
        const mem = this.memory.get(src.id) ?? this.newMemory(src.id, now);
        if (mem.visible) continue;
        // hearing gives an approximate position, worse when far away
        const err = 1 + d * 0.08;
        mem.pos.x = ev.pos.x + this.rng.gauss() * err; mem.pos.y = src.pos.y; mem.pos.z = ev.pos.z + this.rng.gauss() * err;
        mem.vel.x = mem.vel.y = mem.vel.z = 0;
        mem.lastUpdate = now; mem.source = 'sound'; mem.confidence = Math.max(0.2, 1 - d / range);
        this.memory.set(src.id, mem);
      } else if (ev.t === 'hit') {
        this.underFireUntil = now + 2.5;
        this.damageTaken += ev.dmg;
        const att = game.get(ev.attacker);
        if (!att) continue;
        // like a human damage indicator: direction is known, exact position is not
        const dx = att.pos.x - self.pos.x, dz = att.pos.z - self.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        this.lastDamageDir = v3(dx / d, 0, dz / d);
        const mem = this.memory.get(att.id) ?? this.newMemory(att.id, now);
        if (!mem.visible) {
          const err = 1.5 + d * 0.06;
          mem.pos.x = att.pos.x + this.rng.gauss() * err; mem.pos.y = att.pos.y; mem.pos.z = att.pos.z + this.rng.gauss() * err;
          mem.lastUpdate = now; mem.source = 'damage'; mem.confidence = 0.6;
        }
        this.memory.set(att.id, mem);
      }
    }
    this.pending.length = 0;

    // forget stale memories
    for (const [id, m] of this.memory) {
      if (!m.visible && now - m.lastUpdate > prof.memorySpan) this.memory.delete(id);
    }
  }

  /**
   * Continuous tracking of the current focus target (like a human keeping their eyes on it):
   * re-checks line of sight every tick for this one enemy so the bot stops firing the moment
   * the target ducks behind cover. Returns whether it is still visible.
   */
  track(game: Game, m: EnemyMemory): boolean {
    const e = game.get(m.id);
    if (!e || !e.alive) { m.visible = false; return false; }
    const self = this.self;
    const eye = this.eyeTmp; eye.x = self.pos.x; eye.y = self.pos.y + PLAYER.eyeHeight; eye.z = self.pos.z;
    const t = this.tgtTmp; t.x = e.pos.x; t.y = e.pos.y + headYOf(e); t.z = e.pos.z;
    // a SHROUDed target beyond its reveal range is lost, exactly as for a human looking at it
    if (game.concealed(e, Math.hypot(e.pos.x - self.pos.x, e.pos.y - self.pos.y, e.pos.z - self.pos.z))) { m.visible = false; return false; }
    this.raysCast++;
    let ok = game.world.segmentClear(eye, t);
    if (!ok) { t.y = e.pos.y + 1.0; this.raysCast++; ok = game.world.segmentClear(eye, t); }
    if (!ok) m.visible = false;
    return ok;
  }
  private eyeTmp = v3(); private tgtTmp = v3();

  /** Merge a teammate's callout (already delayed by the team brain). */
  receiveCallout(id: number, pos: Vec3, time: number, now: number) {
    const mem = this.memory.get(id);
    if (mem && (mem.visible || mem.lastUpdate >= time)) return;
    const m = mem ?? this.newMemory(id, now);
    m.pos.x = pos.x; m.pos.y = pos.y; m.pos.z = pos.z;
    m.vel.x = m.vel.y = m.vel.z = 0;
    m.lastUpdate = time; m.source = 'callout'; m.confidence = 0.7;
    this.memory.set(id, m);
  }

  private newMemory(id: number, now: number): EnemyMemory {
    return {
      id, pos: v3(), vel: v3(), lastSeen: -Infinity, lastUpdate: now, visible: false, visibleSince: now,
      reaction: 0.5, source: 'sight', confidence: 0, healthSeen: 100, reloadingSeen: false,
    };
  }

  /** Enemy is visible and the bot has had time to react to it. */
  reacted(m: EnemyMemory, now: number): boolean { return m.visible && now - m.visibleSince >= m.reaction; }

  /** Believed position extrapolated by known velocity (never the true position). */
  predicted(m: EnemyMemory, now: number, tracking: number, out: Vec3): Vec3 {
    const dt = Math.min(0.5, now - m.lastUpdate) * tracking;
    out.x = m.pos.x + m.vel.x * dt; out.y = m.pos.y; out.z = m.pos.z + m.vel.z * dt;
    return out;
  }

  forget(id: number) { this.memory.delete(id); }
  reset() { this.memory.clear(); this.pending.length = 0; this.underFireUntil = 0; this.damageTaken = 0; }
}

/** Hook for future stealth abilities: concealed players cannot be seen by bots. */
