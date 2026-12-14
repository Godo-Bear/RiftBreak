import { BotManager } from '../shared/ai/botManager';
import { botName, PERSONALITIES } from '../shared/ai/profiles';
import { TICK_DT } from '../shared/config';
import { mapById, type MapId } from '../shared/map';
import { lerp, v3, type Vec3 } from '../shared/math';
import type { NavGrid } from '../shared/nav/navgrid';
import { matchResult, rosterOf } from '../shared/net/protocol';
import { Game } from '../shared/sim/game';
import { teamClashConfig } from '../shared/sim/teamclash';
import type { ModeId } from '../shared/modes';
import type { Difficulty, InputCmd } from '../shared/sim/types';
import { newViewPlayer, type ClientMatchState, type MatchDriver } from './state';
import type { Loadout } from '../shared/loadout';
import type { MissionDef } from '../shared/story/campaign';
import { missionConfig, MissionRunner, populateMission } from '../shared/story/mission';

export interface PracticeOptions {
  mode?: ModeId;
  teamSize: number;
  difficulty: Difficulty;
  /** 'play' = you + bots, 'spectate' = bot-only match */
  role: 'play' | 'spectate';
  playerName: string;
  loadout?: Loadout;
  cosmetic?: number;
  timeLimit?: number;
  scoreLimit?: number;
  /** Campaign mission: builds the mission's squads and tracks its objective. */
  mission?: MissionDef;
  /** Arena (ignored for missions, which name their own). */
  map?: MapId;
  /** Campaign difficulty: enemy skill shift (-1 .. +1). */
  storyShift?: number;
}

/**
 * Offline practice: the browser is the authority and runs the exact same
 * Game + BotManager as the dedicated server. No network connection needed.
 */
export class LocalDriver implements MatchDriver {
  readonly game: Game;
  readonly bots: BotManager;
  readonly state: ClientMatchState;
  readonly localId: number;
  readonly online = false;
  private acc = 0;
  private prev = new Map<number, Vec3>();
  readonly mission: MissionRunner | null = null;

  constructor(opts: PracticeOptions, nav: NavGrid) {
    const m = opts.mission;
    const cfg = m
      ? missionConfig(m)
      : teamClashConfig(opts.teamSize, { mode: opts.mode ?? 'clash', ...(opts.timeLimit ? { timeLimit: opts.timeLimit } : {}), ...(opts.scoreLimit ? { scoreLimit: opts.scoreLimit } : {}) });
    const seed = (Date.now() % 100000) + 1;
    const map = mapById(m ? m.map : opts.map);
    this.game = new Game(map, cfg, seed, nav);
    this.bots = new BotManager(this.game, seed + 3);
    let you = -1, bi = 0;
    if (m) {
      // campaign: you + allies (team 0) against the mission's enemy squad (team 1)
      you = populateMission(this.game, this.bots, m, { name: opts.playerName, controller: 'human', loadout: opts.loadout, cosmetic: opts.cosmetic }, opts.storyShift ?? 0);
      this.mission = new MissionRunner(this.game, m, you);
    }
    const order0 = ['assault', 'tactical', 'support', 'defender'] as const;
    const order1 = ['tactical', 'assault', 'defender', 'support'] as const;
    for (const team of m ? [] : [0, 1]) {
      for (let i = 0; i < cfg.teamSize; i++) {
        if (team === 0 && i === 0 && opts.role === 'play') {
          you = this.game.addPlayer({ name: opts.playerName, team, controller: 'human', loadout: opts.loadout, cosmetic: opts.cosmetic }).id;
          continue;
        }
        const slot = opts.role === 'play' && team === 0 ? i - 1 : i;
        const pers = (team === 0 ? order0 : order1)[slot % 4] ?? PERSONALITIES[bi % 4];
        this.game.addPlayer({ name: botName(bi++), team, controller: 'bot', personality: pers, difficulty: opts.difficulty });
      }
    }
    this.localId = you;
    this.state = {
      info: { matchId: 'local', mapId: map.id, cfg, roster: rosterOf(this.game), you, private: true, botDifficulty: opts.difficulty, seed },
      phase: this.game.mode.phase, timeLeft: cfg.timeLimit, warmupLeft: cfg.warmup, loadoutLeft: this.game.mode.loadoutLeft, scores: [0, 0],
      players: new Map(), projectiles: [], fields: [], stations: [], events: [], result: null, ping: 0,
    };
    for (const r of this.state.info.roster) this.state.players.set(r.id, newViewPlayer(r));
    this.copy();
  }

  update(dt: number, sample: () => InputCmd | null) {
    this.state.events = [];
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= TICK_DT) {
      this.acc -= TICK_DT;
      for (const p of this.game.players) { const pv = this.prev.get(p.id) ?? v3(); pv.x = p.pos.x; pv.y = p.pos.y; pv.z = p.pos.z; this.prev.set(p.id, pv); }
      const cmd = sample();
      if (cmd && this.localId >= 0) this.game.setInput(this.localId, cmd);
      this.bots.update();
      this.game.step();
      this.mission?.step(TICK_DT);
      this.state.events.push(...this.game.events);
      this.copy();
      if (this.game.mode.phase === 'ended' && !this.state.result) this.state.result = matchResult(this.game);
    }
  }

  private copy() {
    const g = this.game, s = this.state;
    s.phase = g.mode.phase; s.timeLeft = g.mode.timeLeft; s.warmupLeft = Math.max(0, g.mode.warmupLeft); s.loadoutLeft = Math.max(0, g.mode.loadoutLeft);
    s.scores = [g.mode.scores[0], g.mode.scores[1]];
    s.stations = g.stationCd.slice();
    for (const p of g.players) {
      const v = s.players.get(p.id)!;
      v.pos.x = p.pos.x; v.pos.y = p.pos.y; v.pos.z = p.pos.z;
      v.vel.x = p.vel.x; v.vel.y = p.vel.y; v.vel.z = p.vel.z;
      v.yaw = p.yaw; v.pitch = p.pitch; v.health = p.health; v.alive = p.alive; v.grounded = p.grounded;
      v.sprinting = p.sprinting; v.aiming = p.aiming; v.crouching = p.crouching; v.crouchT = p.crouchT; v.firing = p.input.fire && (p.weapon.ammo > 0 || g.activeWeapon(p).melee) && p.weapon.reloadTimer <= 0;
      v.spawnProtect = p.spawnProtect > 0;
      v.ammo = p.weapon.ammo; v.reserve = p.weapon.reserve; v.reloadTimer = p.weapon.reloadTimer;
      v.voltCd = p.powers.voltCd; v.gravityCd = p.powers.gravityCd; v.disrupted = p.powers.disruptedFor; v.respawnTimer = p.respawnTimer;
      v.botControlled = p.controller === 'bot'; v.connected = p.connected;
      v.loadout = p.loadout; v.nextLoadout = p.nextLoadout; v.slot = p.slot; v.ready = p.ready; v.cloaked = p.powers.cloakFor > 0; v.cosmetic = p.cosmetic; v.arsenal = p.arsenal;
      v.kills = p.stats.kills; v.deaths = p.stats.deaths; v.assists = p.stats.assists; v.score = p.stats.score; v.damage = p.stats.damage;
    }
    s.projectiles = g.projectiles.map((p) => ({ id: p.id, kind: p.kind, team: p.team, pos: { ...p.pos }, vel: { ...p.vel } }));
    s.fields = g.fields.map((f) => ({ id: f.id, kind: f.kind, team: f.team, pos: { ...f.pos }, radius: f.radius, life: f.life, maxLife: f.maxLife }));
  }

  renderPos(id: number, out: Vec3): Vec3 {
    const p = this.game.get(id), pv = this.prev.get(id);
    if (!p) return out;
    const a = this.acc / TICK_DT;
    if (!pv || !p.alive) { out.x = p.pos.x; out.y = p.pos.y; out.z = p.pos.z; return out; }
    // avoid smearing across respawn teleports
    if (Math.abs(pv.x - p.pos.x) + Math.abs(pv.z - p.pos.z) > 4) { out.x = p.pos.x; out.y = p.pos.y; out.z = p.pos.z; return out; }
    out.x = lerp(pv.x, p.pos.x, a); out.y = lerp(pv.y, p.pos.y, a); out.z = lerp(pv.z, p.pos.z, a);
    return out;
  }

  setLoadout(l: Loadout, cosmetic?: number) {
    if (this.localId < 0) return;
    this.game.setLoadout(this.localId, l);
    if (cosmetic !== undefined) this.game.setCosmetic(this.localId, cosmetic);
  }
  setReady(ready: boolean) { if (this.localId >= 0) this.game.setReady(this.localId, ready); }

  leave() {}
}
