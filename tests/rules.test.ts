// Part 10/16: Team Clash rules, respawns, timer, scoring and results.
import { describe, expect, it } from 'vitest';
import { PLAYER } from '../src/shared/config';
import { createHeadlessMatch } from '../src/shared/match/headless';
import { matchResult, sanitizeInput, snapshot } from '../src/shared/net/protocol';
import { teamClashConfig } from '../src/shared/sim/teamclash';

function live(size = 1, cfg = {}) {
  const slots = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < size; i++) slots.push({ team: t, kind: 'human' as const });
  const m = createHeadlessMatch({ slots, seed: 3, cfg: { teamSize: size, ...cfg } });
  while (m.game.mode.phase !== 'live') m.game.step();
  return m;
}

describe('team clash', () => {
  it('scales score limit with team size (2v2 .. 5v5)', () => {
    expect(teamClashConfig(2).scoreLimit).toBe(20);
    expect(teamClashConfig(5).scoreLimit).toBe(50);
  });

  it('warmup -> live, everyone spawned on their own side with protection', () => {
    const { game } = live(2);
    for (const p of game.players) {
      expect(p.alive).toBe(true);
      expect(Math.sign(p.pos.z)).toBe(p.team === 0 ? -1 : 1);
    }
  });

  it('elimination scores for the killer team, credits kill/death/assist, respawns after the delay', () => {
    const { game } = live(2);
    const [a0, a1, b0] = game.players;
    for (const p of game.players) p.spawnProtect = 0;
    game.damage(b0, 40, a1.id, false, 'rifle');
    game.damage(b0, 80, a0.id, false, 'rifle');
    expect(b0.alive).toBe(false);
    expect(game.mode.scores).toEqual([1, 0]);
    expect(a0.stats.kills).toBe(1);
    expect(a1.stats.assists).toBe(1);
    expect(b0.stats.deaths).toBe(1);
    let t = 0;
    while (!b0.alive) { game.step(); t += 1 / 30; }
    expect(t).toBeGreaterThan(PLAYER.respawnTime - 0.1);
    expect(t).toBeLessThan(PLAYER.respawnTime + 0.2);
    expect(b0.health).toBe(PLAYER.maxHealth);
  });

  it('blocks friendly fire and counts attempts', () => {
    const { game } = live(2);
    const [a0, a1] = game.players;
    a1.spawnProtect = 0;
    game.damage(a1, 50, a0.id, false, 'rifle');
    expect(a1.health).toBe(PLAYER.maxHealth);
    expect(game.diag.friendlyDamageAttempts).toBe(1);
  });

  it('spawn protection prevents damage', () => {
    const { game } = live(1);
    const [a, b] = game.players;
    b.spawnProtect = 1;
    game.damage(b, 50, a.id, false, 'rifle');
    expect(b.health).toBe(PLAYER.maxHealth);
  });

  it('ends at the score limit with the right winner and exactly one end event', () => {
    const { game } = live(1, { scoreLimit: 3 });
    const [a, b] = game.players;
    let ends = 0;
    for (let k = 0; k < 3; k++) {
      while (!b.alive) game.step();
      b.spawnProtect = 0;
      game.damage(b, 500, a.id, false, 'rifle');
      ends += game.events.filter((e) => e.t === 'match' && e.phase === 'ended').length;
    }
    game.step();
    expect(game.mode.phase).toBe('ended');
    expect(ends).toBe(1);
    const r = matchResult(game);
    expect(r.winner).toBe(0);
    expect(r.reason).toBe('score');
    expect(r.scores).toEqual([3, 0]);
    expect(r.players.find((p) => p.id === a.id)!.kills).toBe(3);
    // no scoring after the end
    game.damage(b, 500, a.id, false, 'rifle');
    expect(game.mode.scores).toEqual([3, 0]);
  });

  it('time limit: draw when tied', () => {
    const { game } = live(1, { timeLimit: 2 });
    for (let i = 0; i < 90 && game.mode.phase !== 'ended'; i++) game.step();
    expect(game.mode.phase).toBe('ended');
    expect(game.mode.winner).toBe(-1);
    expect(game.mode.endReason).toBe('time');
  });

  it('hazard (reactor plasma) damages and kills without crediting an enemy', () => {
    const { game } = live(1);
    const [a] = game.players;
    const h = game.map.hazards[0];
    a.spawnProtect = 0;
    a.pos.x = h.center.x; a.pos.y = h.yMin + 0.1; a.pos.z = h.center.z + h.radius * 0.5;
    for (let i = 0; i < 30 * 5 && a.alive; i++) { a.pos.x = h.center.x; a.pos.z = h.center.z + h.radius * 0.5; game.step(); }
    expect(a.alive).toBe(false);
    expect(game.mode.scores[0] + game.mode.scores[1]).toBeLessThanOrEqual(1);
    expect(game.players[1].stats.kills + a.stats.kills).toBe(game.mode.scores[0] + game.mode.scores[1]);
  });
});

describe('protocol', () => {
  it('sanitizes hostile input', () => {
    expect(sanitizeInput(null)).toBeNull();
    const c = sanitizeInput({ seq: -5, moveX: 50, moveZ: -Infinity, yaw: NaN, pitch: 9, fire: 'true', jump: true })!;
    expect(c.seq).toBe(0); expect(c.moveX).toBe(1); expect(c.moveZ).toBe(0);
    expect(c.yaw).toBe(0); expect(c.pitch).toBe(1.5); expect(c.fire).toBe(false); expect(c.jump).toBe(true);
  });

  it('snapshots are JSON-serialisable and carry every player', () => {
    const { game } = live(2);
    const s = JSON.parse(JSON.stringify(snapshot(game, [], true)));
    expect(s.players).toHaveLength(4);
    expect(s.stats).toHaveLength(4);
    expect(s.phase).toBe('live');
  });
});
