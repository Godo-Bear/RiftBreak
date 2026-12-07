import { encodeCosmetic, encodeLook, lookFromSeed } from '../cosmetics';
import { TICK_DT } from '../config';
import { Rng } from '../rng';
import type { Game } from '../sim/game';
import { BotBrain } from './bot';
import { MapKnowledge } from './mapKnowledge';
import { TeamBrain } from './teamBrain';
import { botLoadout } from './profiles';
import type { Loadout } from '../loadout';

/**
 * Runs the AI for every bot-controlled slot in a Game. Only the authority
 * (dedicated server or the offline host) owns a BotManager, so bots are never
 * duplicated across clients. Call update() once before each game.step().
 */
export class BotManager {
  readonly brains = new Map<number, BotBrain>();
  readonly mk: MapKnowledge;
  readonly teams: [TeamBrain, TeamBrain] = [new TeamBrain(0), new TeamBrain(1)];
  private rng: Rng;
  private phase = 0;
  private equipped = new Set<number>();
  /** Accumulated AI cost in milliseconds (for profiling). */
  aiMs = 0;
  ticks = 0;

  /** Per-bot loadout overrides (campaign squads); merged over the bot's own pick. */
  readonly loadoutOverrides = new Map<number, Partial<Loadout>>();

  constructor(private game: Game, seed = 7, mk?: MapKnowledge) {
    this.mk = mk ?? new MapKnowledge(game.nav);
    this.rng = new Rng(seed);
  }

  /** Create brains for bot-controlled slots, drop brains for slots a human took back. */
  sync() {
    for (const p of this.game.players) {
      // bot slots choose a loadout once (a bot substituting for a human keeps the human's loadout)
      if (p.isBotSlot && !this.equipped.has(p.id)) { this.equipped.add(p.id); this.game.setLoadout(p.id, { ...botLoadout(p.personality, this.rng), ...this.loadoutOverrides.get(p.id) });
        // visual variety only; derived from the id so it never disturbs the AI's random stream
        this.game.setCosmetic(p.id, encodeCosmetic((p.id * 5) % 7, (p.id * 3) % 7, encodeLook(lookFromSeed(p.id * 7 + p.name.length))));
      }
      if (p.controller === 'bot' && !this.brains.has(p.id)) {
        // golden-ratio phase spreads perception / decision work across ticks
        this.phase = (this.phase + 0.618) % 1;
        const b = new BotBrain(p, this.game, this.mk, this.teams[p.team], new Rng(this.rng.int(1, 1e9)), this.phase);
        this.brains.set(p.id, b);
      }
    }
    for (const id of [...this.brains.keys()]) {
      const p = this.game.get(id);
      if (!p || p.controller !== 'bot') {
        this.teams.forEach((t) => t.releaseFlank(id));
        this.brains.delete(id);
      }
    }
  }

  update() {
    const t0 = performance.now();
    this.sync();
    const game = this.game, events = game.events;
    const teamOf = (id: number) => game.get(id)?.team;
    // learn from last tick's events: deaths and damage make areas "dangerous" for that team
    for (const e of events) {
      if (e.t === 'kill') { const v = game.get(e.victim); if (v) this.mk.addDanger(v.team, v.pos, 1); }
      else if (e.t === 'hit') { const v = game.get(e.target); if (v) this.mk.addDanger(v.team, v.pos, 0.05); }
    }
    if (this.ticks % 30 === 0) this.mk.decayDanger(1);
    for (const tb of this.teams) { tb.observe(events, teamOf, game.time); tb.update(game.time); }
    for (const b of this.brains.values()) b.perception.observe(events);
    for (const [id, b] of this.brains) game.setInput(id, { ...b.tick(TICK_DT) });
    this.ticks++;
    this.aiMs += performance.now() - t0;
  }
}
