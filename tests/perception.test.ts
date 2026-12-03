// Part 16: bots never see through walls, remember last known positions, hear sounds.
import { describe, expect, it } from 'vitest';
import { PLAYER } from '../src/shared/config';
import { createHeadlessMatch } from '../src/shared/match/headless';
import { Perception } from '../src/shared/ai/perception';
import { DIFFICULTY } from '../src/shared/ai/profiles';
import { Rng } from '../src/shared/rng';
import { yawTo } from '../src/shared/math';
import type { Game } from '../src/shared/sim/game';

function setup() {
  const { game } = createHeadlessMatch({ slots: [{ team: 0, kind: 'bot', difficulty: 'elite' }, { team: 1, kind: 'human' }], seed: 2 });
  const [bot, enemy] = game.players;
  bot.alive = enemy.alive = true;
  return { game, bot, enemy, per: new Perception(bot, DIFFICULTY.elite, new Rng(1), 0) };
}

const eye = (p: { x: number; y: number; z: number }, h: number) => ({ x: p.x, y: p.y + h, z: p.z });

/** Find two ground nav positions 6-25 m apart whose line of sight is (blocked | clear). */
function findPair(game: Game, blocked: boolean, seed: number) {
  const nav = game.nav, rng = new Rng(seed);
  for (let tries = 0; tries < 20000; tries++) {
    const a = rng.int(0, nav.count - 1), b = rng.int(0, nav.count - 1);
    const pa = { x: nav.x[a], y: nav.y[a], z: nav.z[a] }, pb = { x: nav.x[b], y: nav.y[b], z: nav.z[b] };
    const d = Math.hypot(pa.x - pb.x, pa.z - pb.z);
    if (d < 6 || d > 25 || Math.abs(pa.y - pb.y) > 0.5) continue;
    const head = game.world.segmentClear(eye(pa, PLAYER.eyeHeight), eye(pb, PLAYER.headY));
    const chest = game.world.segmentClear(eye(pa, PLAYER.eyeHeight), eye(pb, 1.0));
    if (blocked ? !head && !chest : head && chest) return { pa, pb };
  }
  throw new Error('no pair found');
}

function place(p: { pos: { x: number; y: number; z: number } }, at: { x: number; y: number; z: number }) { p.pos.x = at.x; p.pos.y = at.y; p.pos.z = at.z; }

describe('perception', () => {
  it('never sees an enemy behind a wall, even facing it at close range (no wallhacks)', () => {
    for (let k = 0; k < 25; k++) {
      const { game, bot, enemy, per } = setup();
      const { pa, pb } = findPair(game, true, 100 + k);
      place(bot, pa); place(enemy, pb);
      bot.yaw = yawTo(pa.x, pa.z, pb.x, pb.z);
      for (let i = 0; i < 10; i++) { game.time += 0.1; per.update(game, 0.1); }
      expect(per.memory.get(enemy.id)?.visible ?? false).toBe(false);
    }
  });

  it('sees an enemy in the open within its field of view', () => {
    const { game, bot, enemy, per } = setup();
    const { pa, pb } = findPair(game, false, 7);
    place(bot, pa); place(enemy, pb);
    bot.yaw = yawTo(pa.x, pa.z, pb.x, pb.z);
    per.update(game, 1);
    expect(per.memory.get(enemy.id)?.visible).toBe(true);
  });

  it('does not see an enemy directly behind it (field of view)', () => {
    const { game, bot, enemy, per } = setup();
    const { pa, pb } = findPair(game, false, 7);
    place(bot, pa); place(enemy, pb);
    bot.yaw = yawTo(pa.x, pa.z, pb.x, pb.z) + Math.PI;
    per.update(game, 1);
    expect(per.memory.get(enemy.id)?.visible ?? false).toBe(false);
  });

  it('remembers the last known position, not the true one, after the enemy hides', () => {
    const { game, bot, enemy, per } = setup();
    const { pa, pb } = findPair(game, false, 9);
    place(bot, pa); place(enemy, pb);
    bot.yaw = yawTo(pa.x, pa.z, pb.x, pb.z);
    per.update(game, 1);
    const seen = { ...per.memory.get(enemy.id)!.pos };
    // teleport the enemy somewhere the bot cannot see
    const hidden = findPair(game, true, 11);
    place(bot, hidden.pa); place(enemy, hidden.pb);
    bot.yaw = yawTo(hidden.pa.x, hidden.pa.z, hidden.pb.x, hidden.pb.z);
    game.time += 0.5; per.update(game, 1);
    const m = per.memory.get(enemy.id)!;
    expect(m.visible).toBe(false);
    expect(m.pos.x).toBeCloseTo(seen.x); expect(m.pos.z).toBeCloseTo(seen.z);
  });

  it('reaction delay: a fresh sighting is not "reacted" to instantly', () => {
    const { game, bot, enemy, per } = setup();
    const { pa, pb } = findPair(game, false, 13);
    place(bot, pa); place(enemy, pb);
    bot.yaw = yawTo(pa.x, pa.z, pb.x, pb.z);
    per.update(game, 1);
    const m = per.memory.get(enemy.id)!;
    expect(per.reacted(m, game.time)).toBe(false);
    expect(m.reaction).toBeGreaterThanOrEqual(DIFFICULTY.elite.reaction[0] * 0.45 - 1e-9);
    expect(per.reacted(m, game.time + 2)).toBe(true);
  });

  it('hears gunfire behind walls and gets an approximate position', () => {
    const { game, bot, enemy, per } = setup();
    const { pa, pb } = findPair(game, true, 21);
    place(bot, pa); place(enemy, pb);
    per.observe([{ t: 'sound', kind: 'gunshot', pos: { ...pb }, src: enemy.id, team: enemy.team }]);
    per.update(game, 1);
    const m = per.memory.get(enemy.id);
    expect(m).toBeDefined();
    expect(m!.visible).toBe(false);
    expect(m!.source).toBe('sound');
    expect(m!.confidence).toBeLessThan(1);
  });

  it('ignores sounds made by teammates', () => {
    const { game, bot, per } = setup();
    per.observe([{ t: 'sound', kind: 'gunshot', pos: { ...bot.pos, x: bot.pos.x + 5 }, src: 99, team: bot.team }]);
    per.update(game, 1);
    expect(per.memory.size).toBe(0);
  });
});
