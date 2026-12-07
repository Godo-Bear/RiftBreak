import { botName, PERSONALITIES } from '../ai/profiles';
import type { BotManager } from '../ai/botManager';
import { mapById } from '../map';
import type { AddPlayerOpts } from '../sim/game';
import { teamClashConfig } from '../sim/teamclash';
import type { ZoneDef } from '../map/types';
import type { Game } from '../sim/game';
import { shiftDifficulty, type MissionDef } from './campaign';

export interface MissionProgress {
  /** Objective progress, 0..goal (kills, seconds held/survived, team score). */
  value: number;
  goal: number;
  deaths: number;
  lives: number | null;
  elapsed: number;
  /** Hold objectives: is the zone being captured right now, or contested? */
  zoneState: 'idle' | 'capturing' | 'contested';
  done: boolean;
  won: boolean;
  stars: number;
  failReason: string | null;
}

/** Match config for a mission: squad sizes, its mode and time limit, and a score limit only for team-score goals. */
export function missionConfig(m: MissionDef) {
  return teamClashConfig(Math.max(m.allies.length + 1, m.enemies.length), {
    mode: m.mode ?? 'clash', timeLimit: m.timeLimit, scoreLimit: m.objective.kind === 'teamScore' ? m.objective.count : 9999,
  });
}

/** Add the mission's squads: `you` + allies on team 0, the enemy squad on team 1. Returns your player id. */
export function populateMission(game: Game, bots: BotManager, m: MissionDef, you: Omit<AddPlayerOpts, 'team'>, enemyShift = 0): number {
  const id = game.addPlayer({ ...you, team: 0 }).id;
  let bi = 0;
  [m.allies, m.enemies].forEach((squad, team) => squad.forEach((s, i) => {
    const p = game.addPlayer({ name: s.name ?? botName(bi++), team, controller: 'bot', personality: s.pers ?? PERSONALITIES[(i + team) % 4], difficulty: team === 1 ? shiftDifficulty(s.diff, enemyShift) : s.diff });
    if (s.loadout) bots.loadoutOverrides.set(p.id, s.loadout);
  }));
  return id;
}

/** Zone bounds used by hold objectives (also drawn by the client). */
export function missionZone(m: MissionDef): ZoneDef | null {
  return m.objective.kind === 'hold' ? mapById(m.map).zones.find((z) => z.id === (m.objective as { zone: string }).zone) ?? null : null;
}

/** Ability sources: a kill counts for an ability objective if you hit that enemy with it shortly before they went down. */
export const ABILITY_SRCS = ['volt', 'storm', 'gravity', 'mine'];
export const TAG_SECONDS = 6;

export function inZone(z: ZoneDef, p: { x: number; y: number; z: number }) {
  return p.x >= z.min[0] && p.x <= z.max[0] && p.z >= z.min[1] && p.z <= z.max[1] && p.y >= z.yMin && p.y <= z.yMax;
}

/**
 * Tracks a campaign mission on top of an ordinary Game. Call step() after every game.step().
 * Everything is derived from the game's events and state, so missions use the exact same
 * simulation as multiplayer. When the objective is met or failed, the match is ended.
 */
export class MissionRunner {
  readonly progress: MissionProgress;
  private zone: ZoneDef | null;
  private team: number;
  /** victim id -> last time you hit them with an ability the objective asks for */
  private tags = new Map<number, number>();

  constructor(private game: Game, readonly mission: MissionDef, private playerId: number) {
    const o = mission.objective;
    const goal = o.kind === 'kills' || o.kind === 'teamScore' ? o.count : o.kind === 'survive' || o.kind === 'hold' ? o.seconds : 1;
    this.progress = { value: 0, goal, deaths: 0, lives: mission.lives ?? null, elapsed: 0, zoneState: 'idle', done: false, won: false, stars: 0, failReason: null };
    this.zone = missionZone(mission);
    this.team = game.get(playerId)?.team ?? 0;
  }

  step(dt: number) {
    const g = this.game, pr = this.progress, o = this.mission.objective;
    if (pr.done) return;
    if (g.mode.phase === 'ended') { this.finishFromGame(); return; }
    if (g.mode.phase !== 'live') return;
    pr.elapsed += dt;
    for (const e of g.events) {
      if (e.t === 'hit' && o.kind === 'kills' && o.src && e.attacker === this.playerId && ABILITY_SRCS.includes(e.src) && o.src.includes(e.src)) this.tags.set(e.target, g.time);
      if (e.t !== 'kill') continue;
      if (e.victim === this.playerId) pr.deaths++;
      if (o.kind === 'kills') {
        const killer = g.get(e.killer), victim = g.get(e.victim);
        if (!killer || !victim || victim.team === this.team) continue;
        const byPlayer = e.killer === this.playerId;
        const tag = this.tags.get(e.victim);
        this.tags.delete(e.victim);
        // ability objectives: the ability finished them, or you tagged them with it and your team finished them
        const tagged = tag !== undefined && g.time - tag <= TAG_SECONDS && (killer.team === this.team);
        if (o.target ? victim.name === o.target && killer.team === this.team : (byPlayer && (!o.src || o.src.includes(e.src))) || tagged) pr.value++;
      }
    }
    if (o.kind === 'teamScore') pr.value = g.mode.scores[this.team];
    if (o.kind === 'survive') pr.value = Math.min(o.seconds, pr.elapsed);
    if (o.kind === 'hold' && this.zone) {
      let ours = false, theirs = false;
      for (const p of g.players) if (p.alive && inZone(this.zone, p.pos)) { if (p.team === this.team) ours = true; else theirs = true; }
      pr.zoneState = theirs ? (ours ? 'contested' : 'idle') : ours ? 'capturing' : 'idle';
      if (pr.zoneState === 'capturing') pr.value = Math.min(o.seconds, pr.value + dt);
    }
    if (pr.lives !== null && pr.deaths >= pr.lives) return this.finish(false, 'Out of lives');
    if (o.kind !== 'arsenal' && o.kind !== 'teamScore' && pr.value >= pr.goal) return this.finish(true);
  }

  private finishFromGame() {
    const o = this.mission.objective, g = this.game;
    if ((o.kind === 'teamScore' || o.kind === 'arsenal') && g.mode.winner === this.team) this.finish(true);
    else this.finish(false, g.mode.endReason === 'time' ? 'Out of time' : 'The enemy won');
  }

  private finish(won: boolean, why: string | null = null) {
    const pr = this.progress;
    pr.done = true; pr.won = won; pr.failReason = won ? null : why;
    if (won) pr.value = Math.max(pr.value, pr.goal);
    pr.stars = won ? 1 + (pr.deaths <= 1 ? 1 : 0) + (pr.elapsed <= this.mission.par ? 1 : 0) : 0;
    if (this.game.mode.phase !== 'ended') this.game.mode.end(won ? this.team : 1 - this.team, 'mission');
  }
}
