import type { Difficulty } from '../sim/types';
import type { ModeId } from '../modes';
import { mapsForSize, planFromAssignments, type MatchPlan } from './matchmaker';
import type { MapId } from '../map/index';

export type LobbyRole = 0 | 1 | 'spectator';

export interface LobbyMember { clientId: string; name: string; role: LobbyRole }

export interface LobbyState {
  code: string;
  host: string;
  teamSize: number;
  botDifficulty: Difficulty;
  fillBots: boolean;
  mode: ModeId;
  /** Chosen map, or 'random' (picked when the match starts). */
  map: MapId | 'random';
  members: LobbyMember[];
}

/**
 * Private match lobby: the host picks team size and bot difficulty, players
 * pick a team (or spectate), and empty slots are filled with bots on start.
 * With every member spectating this becomes a bot-only match.
 */
export class Lobby {
  state: LobbyState;
  private botCounter = 0;

  constructor(code: string, host: string, hostName: string, teamSize = 2, botDifficulty: Difficulty = 'normal') {
    this.state = { code, host, teamSize, botDifficulty, fillBots: true, mode: 'clash', map: 'random', members: [{ clientId: host, name: hostName, role: 0 }] };
  }

  join(clientId: string, name: string): string | null {
    if (this.state.members.some((m) => m.clientId === clientId)) return null;
    const humans = this.state.members.filter((m) => m.role !== 'spectator');
    if (humans.length >= this.state.teamSize * 2) {
      this.state.members.push({ clientId, name, role: 'spectator' });
      return null;
    }
    const c0 = this.count(0), c1 = this.count(1);
    this.state.members.push({ clientId, name, role: c0 <= c1 ? 0 : 1 });
    return null;
  }

  leave(clientId: string) {
    this.state.members = this.state.members.filter((m) => m.clientId !== clientId);
    if (this.state.host === clientId && this.state.members.length) this.state.host = this.state.members[0].clientId;
  }

  get empty() { return this.state.members.length === 0; }

  count(team: 0 | 1) { return this.state.members.filter((m) => m.role === team).length; }

  setRole(clientId: string, role: LobbyRole): string | null {
    const m = this.state.members.find((x) => x.clientId === clientId);
    if (!m) return 'Not in lobby';
    if (role !== 'spectator' && m.role !== role && this.count(role) >= this.state.teamSize) return 'Team is full';
    m.role = role;
    return null;
  }

  configure(clientId: string, cfg: { teamSize?: number; botDifficulty?: Difficulty; fillBots?: boolean; mode?: ModeId; map?: MapId | 'random' }): string | null {
    if (clientId !== this.state.host) return 'Only the host can change settings';
    if (cfg.teamSize !== undefined) {
      const size = Math.max(1, Math.min(5, Math.floor(cfg.teamSize)));
      if (this.count(0) > size || this.count(1) > size) return 'Too many players for that team size';
      this.state.teamSize = size;
    }
    if (cfg.botDifficulty) this.state.botDifficulty = cfg.botDifficulty;
    if (cfg.fillBots !== undefined) this.state.fillBots = cfg.fillBots;
    if (cfg.mode) this.state.mode = cfg.mode;
    if (cfg.map) this.state.map = cfg.map;
    return null;
  }

  /** Build the match plan, or return an error string. */
  start(clientId: string): MatchPlan | string {
    const s = this.state;
    if (clientId !== s.host) return 'Only the host can start';
    const players = s.members.filter((m) => m.role !== 'spectator') as { clientId: string; name: string; role: 0 | 1 }[];
    if (!s.fillBots && (this.count(0) < s.teamSize || this.count(1) < s.teamSize)) return 'Teams are not full (enable bot fill)';
    if (!s.fillBots && players.length === 0) return 'Nobody is playing';
    const humans = players.map((m) => ({ clientId: m.clientId, name: m.name, team: m.role }));
    const spectators = s.members.filter((m) => m.role === 'spectator').map((m) => m.clientId);
    const pool = mapsForSize(s.teamSize);
    const map = s.map === 'random' ? pool[Math.floor(Math.random() * pool.length)] : s.map;
    return planFromAssignments(s.teamSize, humans, s.botDifficulty, true, spectators, () => this.botCounter++, s.fillBots, s.mode, map);
  }
}

export function lobbyCode(rand: () => number): string {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 5; i++) c += A[Math.floor(rand() * A.length)];
  return c;
}
