import { botName, PERSONALITIES } from '../ai/profiles';
import type { Difficulty, Personality } from '../sim/types';

export interface SlotPlan {
  team: number;
  kind: 'human' | 'bot';
  clientId?: string;
  name: string;
  personality: Personality;
  difficulty: Difficulty;
}

export interface MatchPlan {
  teamSize: number;
  slots: SlotPlan[];
  spectators: string[];
  private: boolean;
  botDifficulty: Difficulty;
}

export interface QueueStatus {
  searching: boolean;
  teamSize: number;
  humansFound: number;
  needed: number;
  elapsed: number;
  /** Seconds until empty slots are filled with bots. */
  fillIn: number;
}

interface Ticket { clientId: string; name: string; teamSize: number; since: number }

export interface MatchmakerOptions {
  /** Seconds to wait for more humans before filling with bots. */
  fillDelay: number;
  botDifficulty: Difficulty;
}

/**
 * Public matchmaking. Real players are always preferred: a match starts
 * immediately when enough humans are queued; otherwise, after `fillDelay`,
 * every queued human is placed and the remaining slots are filled with bots.
 */
export class Matchmaker {
  private queues = new Map<number, Ticket[]>();
  private botCounter = 0;

  constructor(readonly opts: MatchmakerOptions = { fillDelay: 12, botDifficulty: 'normal' }) {}

  enqueue(clientId: string, name: string, teamSize: number, now: number) {
    this.cancel(clientId);
    const size = Math.max(1, Math.min(5, Math.floor(teamSize)));
    const q = this.queues.get(size) ?? [];
    q.push({ clientId, name, teamSize: size, since: now });
    this.queues.set(size, q);
  }

  cancel(clientId: string): boolean {
    let found = false;
    for (const [k, q] of this.queues) {
      const n = q.filter((t) => t.clientId !== clientId);
      if (n.length !== q.length) found = true;
      this.queues.set(k, n);
    }
    return found;
  }

  isQueued(clientId: string): boolean {
    for (const q of this.queues.values()) if (q.some((t) => t.clientId === clientId)) return true;
    return false;
  }

  status(clientId: string, now: number): QueueStatus | null {
    for (const [size, q] of this.queues) {
      const t = q.find((x) => x.clientId === clientId);
      if (!t) continue;
      const oldest = q[0];
      return {
        searching: true, teamSize: size,
        humansFound: Math.min(q.length, size * 2), needed: size * 2,
        elapsed: now - t.since,
        fillIn: Math.max(0, this.opts.fillDelay - (now - oldest.since)),
      };
    }
    return null;
  }

  /** Returns matches that should start now. */
  tick(now: number): MatchPlan[] {
    const plans: MatchPlan[] = [];
    for (const [size, q] of this.queues) {
      const full = size * 2;
      while (q.length >= full) plans.push(this.build(size, q.splice(0, full)));
      if (q.length > 0 && now - q[0].since >= this.opts.fillDelay) plans.push(this.build(size, q.splice(0, full)));
    }
    return plans;
  }

  private build(size: number, tickets: Ticket[]): MatchPlan {
    const humans = tickets.map((t) => ({ clientId: t.clientId, name: t.name, team: -1 }));
    // balance humans across teams (alternate), so bots fill evenly
    humans.forEach((h, i) => { h.team = i % 2; });
    return planFromAssignments(size, humans, this.opts.botDifficulty, false, [], () => this.botCounter++);
  }
}

/**
 * Turn human team assignments into a full roster, filling remaining slots with
 * bots of varied personalities. Shared by public matchmaking and private lobbies.
 */
export function planFromAssignments(
  teamSize: number,
  humans: { clientId: string; name: string; team: number }[],
  botDifficulty: Difficulty,
  isPrivate: boolean,
  spectators: string[],
  nextBot: () => number,
  fillBots = true,
): MatchPlan {
  const slots: SlotPlan[] = [];
  for (const team of [0, 1]) {
    const mine = humans.filter((h) => h.team === team).slice(0, teamSize);
    // personality / difficulty only matter if a bot has to substitute for this human after a disconnect
    for (const h of mine) slots.push({ team, kind: 'human', clientId: h.clientId, name: h.name, personality: 'support', difficulty: botDifficulty });
    if (!fillBots) continue;
    // personalities rotate so every team gets a mix (assault, tactical, support, defender, ...)
    const order: Personality[] = team === 0 ? ['assault', 'tactical', 'support', 'defender'] : ['tactical', 'assault', 'defender', 'support'];
    for (let i = mine.length; i < teamSize; i++) {
      const n = nextBot();
      slots.push({ team, kind: 'bot', name: botName(n), personality: order[(i - mine.length) % 4] ?? PERSONALITIES[n % 4], difficulty: botDifficulty });
    }
  }
  return { teamSize, slots, spectators, private: isPrivate, botDifficulty };
}
