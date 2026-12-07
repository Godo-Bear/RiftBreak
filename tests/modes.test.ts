// Game modes, loadout phase, cosmetics encoding and mode-aware matchmaking.
import { describe, expect, it } from 'vitest';
import { PLAYER, POWERS } from '../src/shared/config';
import { decodeCosmetic, decodeLook, DEFAULT_LOOK, encodeCosmetic, encodeLook, LOOK_KEYS, LOOK_OPTIONS, lookFromSeed, type Look } from '../src/shared/cosmetics';
import { decodeLoadout, encodeLoadout } from '../src/shared/loadout';
import { createHeadlessMatch } from '../src/shared/match/headless';
import { Lobby } from '../src/shared/match/lobby';
import { Matchmaker } from '../src/shared/match/matchmaker';
import { ARSENAL_LADDER, MODES } from '../src/shared/modes';
import { encodePlayer } from '../src/shared/net/protocol';
import { teamClashConfig } from '../src/shared/sim/teamclash';
import { emptyInput } from '../src/shared/sim/types';
import type { ModeId } from '../src/shared/modes';

function live(mode: ModeId, size = 1) {
  const slots = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < size; i++) slots.push({ team: t, kind: 'human' as const });
  const m = createHeadlessMatch({ slots, seed: 5, cfg: { teamSize: size, mode } });
  for (const p of m.game.players) m.game.setReady(p.id, true);
  while (m.game.mode.phase !== 'live') m.game.step();
  for (const p of m.game.players) p.spawnProtect = 0;
  return m;
}

describe('loadout phase', () => {
  it('starts with a 30s loadout phase that waits for humans, and skips once everyone is ready', () => {
    const { game } = createHeadlessMatch({ slots: [{ team: 0, kind: 'human' }, { team: 1, kind: 'bot' }], seed: 1 });
    expect(game.mode.phase).toBe('loadout');
    expect(game.mode.loadoutLeft).toBe(30);
    for (let i = 0; i < 60; i++) game.step();
    expect(game.mode.phase).toBe('loadout'); // the human has not readied up
    game.setReady(game.players[0].id, true);
    game.step();
    expect(game.mode.phase).toBe('warmup');
  });

  it('players are frozen during the loadout phase and a chosen loadout applies immediately', () => {
    const { game } = createHeadlessMatch({ slots: [{ team: 0, kind: 'human' }, { team: 1, kind: 'human' }], seed: 1 });
    const p = game.players[0];
    const z0 = p.pos.z;
    game.setInput(p.id, { ...emptyInput(), seq: 1, moveZ: 1, yaw: p.yaw });
    for (let i = 0; i < 30; i++) game.step();
    expect(p.pos.z).toBe(z0);
    game.setLoadout(p.id, { primary: 'ls3', secondary: 'p4', q: 'dash', e: 'mend', gear: 'hands' });
    expect(p.loadout.primary).toBe('ls3');
    expect(p.weapons[0].ammo).toBe(10);
  });
});

describe('game modes', () => {
  it('every mode has a config; Arsenal Run does not end on eliminations', () => {
    for (const id of Object.keys(MODES) as ModeId[]) expect(teamClashConfig(2, { mode: id }).mode).toBe(id);
    expect(teamClashConfig(2, { mode: 'arsenal' }).scoreLimit).toBeGreaterThan(100);
  });

  it('Arsenal Run: each kill advances the ladder and swaps the gun; a knife-stage kill wins', () => {
    const { game } = live('arsenal');
    const [a, b] = game.players;
    expect(a.loadout.primary).toBe(ARSENAL_LADDER[0]);
    for (let stage = 0; stage < ARSENAL_LADDER.length; stage++) {
      expect(game.mode.phase).toBe('live');
      expect(a.loadout.primary).toBe(ARSENAL_LADDER[stage]);
      game.damage(b, 999, a.id, false, a.loadout.primary);
      if ((game.mode.phase as string) === 'ended') break;
      for (let i = 0; i < 30 * 5 && !b.alive; i++) game.step();
      b.spawnProtect = 0;
    }
    expect(game.mode.phase).toBe('ended');
    expect(game.mode.winner).toBe(a.team);
    expect(game.mode.endReason).toBe('arsenal');
    expect(game.events.some((e) => e.t === 'arsenal' && e.id === a.id)).toBe(true);
  });

  it('Arsenal Run on time-out: the team furthest up the ladder wins', () => {
    const slots = [{ team: 0, kind: 'human' as const }, { team: 1, kind: 'human' as const }];
    const { game } = createHeadlessMatch({ slots, seed: 2, cfg: { teamSize: 1, mode: 'arsenal', timeLimit: 2 } });
    for (const p of game.players) game.setReady(p.id, true);
    while (game.mode.phase !== 'live') game.step();
    game.players[1].arsenal = 3;
    game.players[0].stats.kills = 9; game.mode.scores = [9, 0]; // more eliminations do not matter here
    while ((game.mode.phase as string) !== 'ended') game.step();
    expect(game.mode.winner).toBe(1);
  });

  it('Low-G: jumps go much higher with the same jump velocity', () => {
    const apex = (mode: ModeId) => {
      const { game } = live(mode);
      const p = game.players[0];
      const y0 = p.pos.y; let top = y0;
      game.setInput(p.id, { ...emptyInput(), seq: 1, jump: true, yaw: p.yaw });
      for (let i = 0; i < 90; i++) { game.step(); top = Math.max(top, p.pos.y); }
      return top - y0;
    };
    const normal = apex('clash'), low = apex('lowgrav');
    expect(normal).toBeCloseTo((PLAYER.jumpVelocity ** 2) / (2 * PLAYER.gravity), 0);
    expect(low).toBeGreaterThan(normal * 2.5);
  });

  it('Overcharge: ability cooldowns are cut', () => {
    const { game } = live('overcharge');
    const p = game.players[0];
    game.setInput(p.id, { ...emptyInput(), seq: 1, volt: true, yaw: p.yaw });
    game.step();
    expect(p.powers.voltCd).toBeGreaterThan(0);
    expect(p.powers.voltCd).toBeLessThanOrEqual(POWERS.volt.cooldown * MODES.overcharge.cooldownMul);
  });
});

describe('cosmetics and encoding', () => {
  it('round-trips cosmetics and rejects junk', () => {
    const def = encodeLook(DEFAULT_LOOK);
    expect(decodeCosmetic(encodeCosmetic(3, 5))).toEqual({ skin: 3, armor: 5, look: def });
    expect(decodeCosmetic(-1)).toEqual({ skin: 0, armor: 0, look: def });
    expect(decodeCosmetic('x')).toEqual({ skin: 0, armor: 0, look: def });
    expect(decodeCosmetic(255).skin).toBeLessThan(16);
    expect(decodeCosmetic(53).look).toBe(def); // codes from older clients (no look) get the default look
  });

  it('appearance: every option of every field round-trips through the cosmetic code, and junk is clamped', () => {
    for (const k of LOOK_KEYS) for (let i = 0; i < LOOK_OPTIONS[k].length; i++) {
      const l = { ...DEFAULT_LOOK, [k]: i };
      const c = encodeCosmetic(8, 8, encodeLook(l));
      expect(Number.isSafeInteger(c)).toBe(true);
      expect(decodeLook(decodeCosmetic(c).look), `${k}=${i}`).toEqual(l);
      expect(decodeCosmetic(c).skin).toBe(8);
    }
    const zero = Object.fromEntries(LOOK_KEYS.map((k) => [k, 0])) as unknown as Look;
    expect(decodeLook(decodeCosmetic(encodeCosmetic(0, 0, encodeLook(zero))).look)).toEqual(zero); // all-zero look is not "no look"
    const max = Object.fromEntries(LOOK_KEYS.map((k) => [k, LOOK_OPTIONS[k].length - 1])) as unknown as Look;
    expect(decodeLook(decodeCosmetic(encodeCosmetic(8, 8, encodeLook(max))).look)).toEqual(max);
    expect(decodeLook(2 ** 30)).toEqual(DEFAULT_LOOK);
    expect(decodeLook(encodeLook({ ...DEFAULT_LOOK, face: 99 })).face).toBe(0);
    // bots get varied looks
    expect(new Set([1, 2, 3, 4, 5, 6].map((i) => encodeLook(lookFromSeed(i)))).size).toBeGreaterThan(4);
  });

  it('cosmetics and arsenal stage travel in the player snapshot; cosmetics never change gameplay', () => {
    const { game } = live('clash');
    const p = game.players[0];
    const hp = p.health, speed = p.loadout;
    game.setCosmetic(p.id, encodeCosmetic(6, 6));
    const t = encodePlayer(p);
    expect(t[24]).toBe(encodeCosmetic(6, 6));
    expect(t[25]).toBe(0);
    expect(p.health).toBe(hp);
    expect(p.loadout).toEqual(speed);
  });

  it('a knife primary (Arsenal final stage) survives the unsanitised snapshot decode', () => {
    const code = encodeLoadout({ primary: 'knife', secondary: 'knife', q: 'volt', e: 'gravity', gear: 'mags' });
    expect(decodeLoadout(code, false).primary).toBe('knife');
    expect(decodeLoadout(code).primary).toBe('vk7'); // client-chosen loadouts are still sanitised
  });
});

describe('mode-aware matchmaking', () => {
  it('queues by team size and mode; plans carry the mode', () => {
    const mm = new Matchmaker({ fillDelay: 5, botDifficulty: 'normal' });
    mm.enqueue('a', 'A', 1, 0, 'arsenal');
    mm.enqueue('b', 'B', 1, 0, 'clash');
    expect(mm.tick(1)).toHaveLength(0); // different modes never match each other
    mm.enqueue('c', 'C', 1, 0, 'arsenal');
    const plans = mm.tick(1);
    expect(plans).toHaveLength(1);
    expect(plans[0].mode).toBe('arsenal');
    expect(mm.status('b', 1)?.mode).toBe('clash');
    const late = mm.tick(10);
    expect(late[0].mode).toBe('clash');
  });

  it('private lobbies let the host pick the mode', () => {
    const l = new Lobby('ABCDE', 'h', 'Host', 2);
    expect(l.configure('x', { mode: 'lowgrav' })).toBeTruthy();
    expect(l.configure('h', { mode: 'lowgrav' })).toBeNull();
    const plan = l.start('h');
    expect(typeof plan === 'object' && plan.mode).toBe('lowgrav');
  });
});
