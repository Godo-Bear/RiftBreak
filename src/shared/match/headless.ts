import { BotManager } from '../ai/botManager';
import { botName, PERSONALITIES } from '../ai/profiles';
import { NEXUS_09 } from '../map/nexus09';
import type { MapDef } from '../map/types';
import type { NavGrid } from '../nav/navgrid';
import { Game } from '../sim/game';
import { teamClashConfig, type TeamClashConfig } from '../sim/teamclash';
import type { Difficulty, Personality } from '../sim/types';

export interface SlotSpec { team: number; kind: 'human' | 'bot'; name?: string; personality?: Personality; difficulty?: Difficulty }

export interface HeadlessOpts {
  map?: MapDef;
  cfg?: Partial<TeamClashConfig> & { teamSize?: number };
  slots: SlotSpec[];
  seed?: number;
  nav?: NavGrid;
}

/** Build a Game + BotManager without any rendering or networking (tests, tools, server). */
export function createHeadlessMatch(o: HeadlessOpts) {
  const cfg = teamClashConfig(o.cfg?.teamSize ?? Math.ceil(o.slots.length / 2), o.cfg);
  const game = new Game(o.map ?? NEXUS_09, cfg, o.seed ?? 1, o.nav);
  let bi = 0;
  for (const s of o.slots) {
    game.addPlayer({
      name: s.name ?? (s.kind === 'bot' ? botName(bi) : `Player${game.players.length + 1}`),
      team: s.team, controller: s.kind,
      personality: s.personality ?? PERSONALITIES[bi % 4],
      difficulty: s.difficulty ?? 'normal',
    });
    if (s.kind === 'bot') bi++;
  }
  const bots = new BotManager(game, (o.seed ?? 1) * 31 + 7);
  return { game, bots };
}
