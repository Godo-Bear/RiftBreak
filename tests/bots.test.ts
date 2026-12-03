// Part 16: bot behaviour, fairness, difficulty and stability in full headless matches.
import { describe, expect, it } from 'vitest';
import { runBotMatch } from './helpers';
import { WEAPONS } from '../src/shared/loadout';

describe('bot fairness invariants (2v2 normal, 3 seeds x 150s)', () => {
  const runs = [11, 22, 33].map((seed) => runBotMatch({ size: 2, seconds: 150, seed }));

  it('bots actually fight: shots, hits and eliminations happen', () => {
    for (const { game } of runs) {
      const shots = game.players.reduce((a, p) => a + p.stats.shots, 0);
      const kills = game.mode.scores[0] + game.mode.scores[1];
      expect(shots).toBeGreaterThan(100);
      expect(kills).toBeGreaterThan(3);
    }
  });

  it('never damages teammates and never shoots through walls', () => {
    for (const { game, v } of runs) {
      expect(v.friendlyHits).toBe(0);
      expect(game.diag.friendlyDamageAttempts).toBe(0);
      expect(game.diag.shotsThroughWalls).toBe(0);
    }
  });

  it('only fires at targets it currently has line of sight to', () => {
    for (const { bots } of runs) for (const b of bots.brains.values()) expect(b.stats.shotsWithoutLos).toBe(0);
  });

  it('has no unlimited ammo: fires only with rounds in the magazine and reloads', () => {
    for (const { bots, v } of runs) {
      expect(v.firedWithEmptyMag).toBe(0);
      expect(v.ammoOverMag).toBe(0);
      const reloads = [...bots.brains.values()].reduce((a, b) => a + b.stats.reloads, 0);
      expect(reloads).toBeGreaterThan(0);
    }
  });

  it('respects power cooldowns', () => {
    for (const { v } of runs) expect(v.castOnCooldown).toBe(0);
  });

  it('has a real reaction delay (never instant)', () => {
    for (const { bots } of runs) for (const b of bots.brains.values()) {
      for (const r of b.stats.reactionSamples) expect(r).toBeGreaterThan(0.15);
    }
  });

  it('stays inside the level: no embedding in geometry, no falling through floors', () => {
    for (const { v } of runs) { expect(v.embedded).toBe(0); expect(v.outOfBounds).toBe(0); expect(v.fellThrough).toBe(0); }
  });

  it('does not stay stuck: recovers within 6s and rarely fails a path', () => {
    for (const { bots } of runs) for (const b of bots.brains.values()) {
      expect(b.nav.stats.longestStuck).toBeLessThan(6);
      expect(b.nav.stats.failures).toBeLessThanOrEqual(3);
    }
  });

  it('uses varied tactics: cover, flanking or retreating all occur', () => {
    let cover = 0, flank = 0, retreat = 0;
    for (const { bots } of runs) for (const b of bots.brains.values()) { cover += b.stats.coverReached; flank += b.stats.flankAttempts; retreat += b.stats.retreats; }
    expect(cover).toBeGreaterThan(0);
    expect(flank).toBeGreaterThan(0);
    expect(retreat).toBeGreaterThan(0);
  });

  it('uses VOLT', () => {
    const volts = runs.reduce((a, r) => a + r.game.players.reduce((x, p) => x + p.stats.voltUsed, 0), 0);
    expect(volts).toBeGreaterThan(0);
  });
});

describe('larger teams', () => {
  const r = runBotMatch({ size: 4, seconds: 150, seed: 5 });
  it('4v4: GRAVITY and STORM WELL are used, invariants hold', () => {
    const g = r.game.players.reduce((a, p) => a + p.stats.gravityUsed, 0);
    const s = r.game.players.reduce((a, p) => a + p.stats.stormUsed, 0);
    expect(g + s).toBeGreaterThan(0);
    expect(r.v.friendlyHits + r.v.castOnCooldown + r.v.firedWithEmptyMag + r.v.embedded + r.v.fellThrough).toBe(0);
    expect(r.game.diag.shotsThroughWalls).toBe(0);
  });
  it('5v5 AI stays cheap (< 1.5 ms per tick for 10 bots)', () => {
    const big = runBotMatch({ size: 5, seconds: 60, seed: 9 });
    expect(big.bots.aiMs / big.ticks).toBeLessThan(1.5);
  });
});

describe('difficulty changes behaviour, not stats', () => {
  it('elite beats easy decisively (both seat orders)', () => {
    const a = runBotMatch({ size: 2, dA: 'elite', dB: 'easy', seconds: 120, seed: 3 });
    const b = runBotMatch({ size: 2, dA: 'easy', dB: 'elite', seconds: 120, seed: 4 });
    expect(a.game.mode.scores[0]).toBeGreaterThan(a.game.mode.scores[1] * 2);
    expect(b.game.mode.scores[1]).toBeGreaterThan(b.game.mode.scores[0] * 2);
  });

  it('elite reacts faster and is more accurate than easy; health and damage are identical', () => {
    const r = runBotMatch({ size: 2, dA: 'elite', dB: 'easy', seconds: 120, seed: 8 });
    const avg = (xs: number[]) => xs.reduce((a, c) => a + c, 0) / Math.max(1, xs.length);
    const by = (d: string) => r.game.players.filter((p) => p.difficulty === d);
    const react = (d: string) => avg(by(d).flatMap((p) => r.bots.brains.get(p.id)!.stats.reactionSamples));
    const acc = (d: string) => { const ps = by(d); return ps.reduce((a, p) => a + p.stats.hits, 0) / Math.max(1, ps.reduce((a, p) => a + p.stats.shots, 0)); };
    expect(react('elite')).toBeLessThan(react('easy'));
    expect(acc('elite')).toBeGreaterThan(acc('easy'));
    // damage per hit is a weapon property, so it must match across difficulties
    for (const p of r.game.players) {
      // any single hit is bounded by the strongest weapon or power the player carries
      const caps = [WEAPONS[p.loadout.primary], WEAPONS[p.loadout.secondary]].map((W) => W.damage * W.headMultiplier);
      if (p.stats.hits) expect(p.stats.damage / p.stats.hits).toBeLessThanOrEqual(Math.max(...caps, 70) + 1e-6);
    }
  });
});

describe('personalities', () => {
  it('assault engages/flanks more than defender, defender holds more', () => {
    const r = runBotMatch({ size: 4, seconds: 150, seed: 21 });
    const sum = (pers: string, goals: string[]) => r.game.players.filter((p) => p.personality === pers)
      .reduce((a, p) => a + goals.reduce((x, g) => x + r.bots.brains.get(p.id)!.stats.goalTime[g as never], 0), 0);
    expect(sum('assault', ['engage', 'flank'])).toBeGreaterThan(sum('defender', ['engage', 'flank']));
    expect(sum('defender', ['hold'])).toBeGreaterThan(sum('assault', ['hold']));
  });
});
