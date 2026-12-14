// Crouch: movement, hitboxes, aim, network input and bots.
import { describe, expect, it } from 'vitest';
import { PLAYER } from '../src/shared/config';
import { WEAPONS } from '../src/shared/loadout';
import { NEXUS_09 } from '../src/shared/map/nexus09';
import { createHeadlessMatch } from '../src/shared/match/headless';
import { encodePlayer, PF, sanitizeInput } from '../src/shared/net/protocol';
import { eyeHeightOf, headYOf } from '../src/shared/sim/movement';
import { emptyInput, type InputCmd, type Player } from '../src/shared/sim/types';
import { v3, viewDir, type Vec3 } from '../src/shared/math';

function duel() {
  const m = createHeadlessMatch({ slots: [{ team: 0, kind: 'human' }, { team: 1, kind: 'human' }], seed: 5, cfg: { teamSize: 1 } });
  while (m.game.mode.phase !== 'live') m.game.step();
  const [a, b] = m.game.players;
  // the open floor in front of team 0's spawn, 10 m apart, facing each other
  const sp = NEXUS_09.spawns.find((s) => s.team === 0)!;
  a.pos.x = sp.pos.x; a.pos.y = sp.pos.y; a.pos.z = sp.pos.z;
  b.pos.x = sp.pos.x - Math.sin(sp.yaw) * 10; b.pos.y = sp.pos.y; b.pos.z = sp.pos.z - Math.cos(sp.yaw) * 10;
  for (const p of [a, b]) { p.vel.x = p.vel.y = p.vel.z = 0; p.spawnProtect = 0; }
  return { ...m, a, b, yawAB: Math.atan2(-(b.pos.x - a.pos.x), -(b.pos.z - a.pos.z)) };
}
let seq = 1;
const input = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(), seq: seq++, ...o });
/** Fire one exact (spread-free) ray from a's eye at a point, and report what it hit. */
function rayAt(game: ReturnType<typeof duel>['game'], a: Player, to: Vec3) {
  const eye = v3(a.pos.x, a.pos.y + eyeHeightOf(a), a.pos.z);
  const dx = to.x - eye.x, dy = to.y - eye.y, dz = to.z - eye.z;
  const yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(dy, Math.hypot(dx, dz));
  game.events.length = 0;
  (game as unknown as { hitscan: (...x: unknown[]) => void }).hitscan(a, eye, viewDir(v3(), yaw, pitch), undefined, false, WEAPONS.vk7);
  return game.events.find((e) => e.t === 'shot') as { hit: number } | undefined;
}

describe('crouch', () => {
  it('eases down over crouchTime, slows you to crouch speed and blocks sprinting', () => {
    const { game, a, yawAB } = duel();
    game.setInput(a.id, input({ crouch: true, sprint: true, moveZ: 1, yaw: yawAB }));
    game.step();
    expect(a.crouching).toBe(true);
    expect(a.crouchT).toBeGreaterThan(0);
    expect(a.crouchT).toBeLessThan(1);
    for (let i = 0; i < 30; i++) { game.setInput(a.id, input({ crouch: true, sprint: true, moveZ: 1, yaw: yawAB })); game.step(); }
    expect(a.crouchT).toBe(1);
    expect(a.sprinting).toBe(false);
    expect(Math.hypot(a.vel.x, a.vel.z)).toBeLessThanOrEqual(PLAYER.crouchSpeed * 1.07 + 1e-6); // speed gear can add 6%
    expect(eyeHeightOf(a)).toBeCloseTo(PLAYER.eyeHeight - PLAYER.crouchDrop, 6);
    for (let i = 0; i < 10; i++) { game.setInput(a.id, input({ yaw: yawAB })); game.step(); }
    expect(a.crouchT).toBe(0);
    expect(a.crouching).toBe(false);
  });

  it('a crouched player\'s head is lower: a shot at standing head height misses, one at the crouched head is a hit', () => {
    const { game, a, b } = duel();
    b.crouching = true; b.crouchT = 1;
    const standingHead = v3(b.pos.x, b.pos.y + PLAYER.headY + 0.05, b.pos.z);
    expect(rayAt(game, a, standingHead)?.hit).toBe(-1);
    const crouchedHead = v3(b.pos.x, b.pos.y + headYOf(b), b.pos.z);
    expect(rayAt(game, a, crouchedHead)?.hit).toBe(b.id);
    b.crouching = false; b.crouchT = 0;
    expect(rayAt(game, a, standingHead)?.hit).toBe(b.id); // standing: the same ray hits
  });

  it('is carried by network input and snapshots', () => {
    expect(sanitizeInput({ ...emptyInput(), crouch: true })!.crouch).toBe(true);
    expect(sanitizeInput({ ...emptyInput(), crouch: 'yes' })!.crouch).toBe(false);
    const { a } = duel();
    a.crouching = true;
    expect(encodePlayer(a)[7] & PF.crouching).toBeTruthy();
  });

  it('bots still find and kill a crouched player (they aim at the lowered head)', () => {
    const m = createHeadlessMatch({ slots: [{ team: 0, kind: 'human' }, { team: 1, kind: 'bot', difficulty: 'hard' }], seed: 9, cfg: { teamSize: 1, timeLimit: 120, scoreLimit: 99 } });
    while (m.game.mode.phase !== 'live') { m.bots.update(); m.game.step(); }
    const you = m.game.players.find((p) => p.team === 0)!;
    let deaths = 0, hitsTaken = 0;
    for (let i = 0; i < 30 * 90; i++) {
      m.game.setInput(you.id, input({ crouch: true, yaw: you.yaw }));
      m.bots.update(); m.game.step();
      for (const e of m.game.events) {
        if (e.t === 'kill' && e.victim === you.id) deaths++;
        if (e.t === 'hit' && e.target === you.id) hitsTaken++;
      }
    }
    expect(hitsTaken).toBeGreaterThan(5);
    expect(deaths).toBeGreaterThan(0);
  });
});
