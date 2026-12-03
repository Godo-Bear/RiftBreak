// Part 9/16: matchmaking compositions, real players first, private/bot-only lobbies.
import { describe, expect, it } from 'vitest';
import { Matchmaker } from '../src/shared/match/matchmaker';
import { Lobby } from '../src/shared/match/lobby';

const count = (plan: { slots: { kind: string; team: number }[] }, kind: string, team?: number) =>
  plan.slots.filter((s) => s.kind === kind && (team === undefined || s.team === team)).length;

describe('public matchmaking (2v2)', () => {
  for (const humans of [4, 3, 2, 1]) {
    it(`${humans} human(s) -> ${4 - humans} bot(s), balanced teams`, () => {
      const mm = new Matchmaker({ fillDelay: 10, botDifficulty: 'hard' });
      for (let i = 0; i < humans; i++) mm.enqueue(`c${i}`, `P${i}`, 2, 0);
      const early = mm.tick(1);
      if (humans === 4) { expect(early).toHaveLength(1); expect(count(early[0], 'bot')).toBe(0); return; }
      expect(early).toHaveLength(0); // waits for real players first
      const plans = mm.tick(10);
      expect(plans).toHaveLength(1);
      const p = plans[0];
      expect(count(p, 'human')).toBe(humans);
      expect(count(p, 'bot')).toBe(4 - humans);
      expect(count(p, 'human', 0) + count(p, 'bot', 0)).toBe(2);
      expect(count(p, 'human', 1) + count(p, 'bot', 1)).toBe(2);
      expect(Math.abs(count(p, 'human', 0) - count(p, 'human', 1))).toBeLessThanOrEqual(1);
      for (const s of p.slots.filter((x) => x.kind === 'bot')) expect(s.difficulty).toBe('hard');
      expect(new Set(p.slots.map((s) => s.name)).size).toBe(4); // unique names
    });
  }

  it('a 5th player starts a new queue instead of joining a full match', () => {
    const mm = new Matchmaker({ fillDelay: 10, botDifficulty: 'normal' });
    for (let i = 0; i < 5; i++) mm.enqueue(`c${i}`, `P${i}`, 2, 0);
    const plans = mm.tick(0.1);
    expect(plans).toHaveLength(1);
    expect(mm.isQueued('c4')).toBe(true);
    expect(mm.status('c4', 1)!.humansFound).toBe(1);
  });

  it('cancel removes the ticket; re-queue never duplicates', () => {
    const mm = new Matchmaker({ fillDelay: 1, botDifficulty: 'normal' });
    mm.enqueue('a', 'A', 2, 0); mm.enqueue('a', 'A', 2, 0); mm.enqueue('a', 'A', 3, 0);
    const plans = mm.tick(2);
    expect(plans).toHaveLength(1);
    expect(count(plans[0], 'human')).toBe(1);
    expect(plans[0].teamSize).toBe(3);
    mm.enqueue('b', 'B', 2, 0); expect(mm.cancel('b')).toBe(true);
    expect(mm.tick(5)).toHaveLength(0);
  });

  it('supports every team size from 1v1 to 5v5 and mixes personalities', () => {
    for (let size = 1; size <= 5; size++) {
      const mm = new Matchmaker({ fillDelay: 0, botDifficulty: 'normal' });
      mm.enqueue('x', 'X', size, 0);
      const [p] = mm.tick(0);
      expect(p.slots).toHaveLength(size * 2);
      if (size >= 4) expect(new Set(p.slots.filter((s) => s.kind === 'bot' && s.team === 1).map((s) => s.personality)).size).toBe(4);
    }
  });
});

describe('private lobbies', () => {
  it('host configures, friends pick teams, bots fill the rest', () => {
    const l = new Lobby('ABCDE', 'h', 'Host', 3, 'easy');
    l.join('f', 'Friend');
    expect(l.setRole('f', 0)).toBeNull();
    expect(l.configure('f', { teamSize: 2 })).toMatch(/host/i);
    expect(l.configure('h', { botDifficulty: 'elite' })).toBeNull();
    const plan = l.start('h');
    if (typeof plan === 'string') throw new Error(plan);
    expect(plan.private).toBe(true);
    expect(count(plan, 'human', 0)).toBe(2);
    expect(count(plan, 'bot', 0)).toBe(1);
    expect(count(plan, 'bot', 1)).toBe(3);
    for (const s of plan.slots.filter((x) => x.kind === 'bot')) expect(s.difficulty).toBe('elite');
  });

  it('everyone spectating = bot-only match', () => {
    const l = new Lobby('ABCDE', 'h', 'Host', 2, 'normal');
    l.setRole('h', 'spectator');
    const plan = l.start('h');
    if (typeof plan === 'string') throw new Error(plan);
    expect(count(plan, 'bot')).toBe(4);
    expect(plan.spectators).toEqual(['h']);
  });

  it('rejects full teams and starting without bot fill when short', () => {
    const l = new Lobby('ABCDE', 'h', 'Host', 1, 'normal');
    l.join('a', 'A'); // goes to team 1
    l.join('b', 'B'); // 1v1 is full -> spectator
    expect(l.state.members.find((m) => m.clientId === 'b')!.role).toBe('spectator');
    expect(l.setRole('b', 0)).toMatch(/full/i);
    l.configure('h', { teamSize: 2, fillBots: false });
    expect(l.start('h')).toMatch(/not full/i);
    expect(l.start('a')).toMatch(/host/i);
  });

  it('host leaving hands host to the next member', () => {
    const l = new Lobby('ABCDE', 'h', 'Host');
    l.join('a', 'A'); l.leave('h');
    expect(l.state.host).toBe('a');
  });
});
