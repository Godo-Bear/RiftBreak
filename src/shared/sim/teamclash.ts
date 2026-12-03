import { MODE_DEFAULTS } from '../config';
import type { MatchPhase } from './types';

export interface TeamClashConfig {
  teamSize: number;   // 2..5 (2v2 .. 5v5)
  scoreLimit: number; // eliminations needed to win
  timeLimit: number;  // seconds
  warmup: number;     // countdown before the match goes live
}

export function teamClashConfig(teamSize = 2, overrides: Partial<TeamClashConfig> = {}): TeamClashConfig {
  const size = Math.max(1, Math.min(5, Math.floor(teamSize)));
  // larger teams need a higher elimination target to keep match length similar
  const scoreLimit = MODE_DEFAULTS.teamClash.scoreLimit + (size - 2) * 10;
  return { ...MODE_DEFAULTS.teamClash, scoreLimit, ...overrides, teamSize: size };
}

/** Team Clash rules: two teams, elimination scoring, timer, respawns. */
export class TeamClash {
  phase: MatchPhase = 'warmup';
  timeLeft: number;
  warmupLeft: number;
  scores: [number, number] = [0, 0];
  /** 0 / 1 = winning team, -1 = draw, null while running. */
  winner: number | null = null;
  endReason: 'score' | 'time' | 'forfeit' | null = null;

  constructor(readonly cfg: TeamClashConfig) {
    this.timeLeft = cfg.timeLimit;
    this.warmupLeft = cfg.warmup;
  }

  get live(): boolean { return this.phase === 'live'; }

  /** Returns a phase change, if one happened this tick. */
  update(dt: number): MatchPhase | null {
    if (this.phase === 'warmup') {
      this.warmupLeft -= dt;
      if (this.warmupLeft <= 0) { this.phase = 'live'; return 'live'; }
    } else if (this.phase === 'live') {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.end(this.scores[0] === this.scores[1] ? -1 : this.scores[0] > this.scores[1] ? 0 : 1, 'time');
        return 'ended';
      }
    }
    return null;
  }

  /** Award an elimination. Returns true if the match ended. */
  onElimination(killerTeam: number, victimTeam: number): boolean {
    if (this.phase !== 'live' || killerTeam === victimTeam || killerTeam < 0) return false;
    this.scores[killerTeam]++;
    if (this.scores[killerTeam] >= this.cfg.scoreLimit) { this.end(killerTeam, 'score'); return true; }
    return false;
  }

  end(winner: number, reason: 'score' | 'time' | 'forfeit') {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    this.winner = winner;
    this.endReason = reason;
  }
}
