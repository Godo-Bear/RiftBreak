// Story campaign: mission data, the objective runner and campaign-only unlocks.
import { beforeAll, describe, expect, it } from 'vitest';
import { BotManager } from '../src/shared/ai/botManager';
import { E_ABILITIES, GEAR_IDS, Q_ABILITIES, WEAPON_IDS } from '../src/shared/loadout';
import { NEXUS_09 } from '../src/shared/map/nexus09';
import { mapById, OUTDOOR_MAPS } from '../src/shared/map';
import { Game } from '../src/shared/sim/game';
import { emptyInput } from '../src/shared/sim/types';
import { POWERS } from '../src/shared/config';
import type { Player } from '../src/shared/sim/types';
import { CHAPTERS, MISSIONS, shiftDifficulty, STORY_START, type MissionDef, type UnlockId } from '../src/shared/story/campaign';
import { missionConfig, MissionRunner, populateMission } from '../src/shared/story/mission';

const ALL_ITEMS: string[] = [...WEAPON_IDS, ...Q_ABILITIES, ...E_ABILITIES, ...GEAR_IDS];

/** A mission with its squads, already live, spawn protection removed. */
function setup(m: MissionDef) {
  const game = new Game(NEXUS_09, missionConfig(m), 3);
  const bots = new BotManager(game, 3);
  const you = populateMission(game, bots, m, { name: 'You', controller: 'human' });
  const run = new MissionRunner(game, m, you);
  game.setReady(you, true);
  bots.update(); // equips the bots
  while (game.mode.phase !== 'live') { game.step(); run.step(1 / 30); }
  for (const p of game.players) p.spawnProtect = 0;
  const step = (n = 1) => { for (let i = 0; i < n; i++) { game.step(); run.step(1 / 30); } };
  // kills made from test code happen between ticks: let the runner see their events before the next step clears them
  const hit = (target: Player, by: number, src: string) => { game.damage(target, 999, by, false, src); run.step(0); };
  return { game, bots, you: game.get(you)!, run, step, hit };
}
const mission = (over: Partial<MissionDef>): MissionDef => ({ ...MISSIONS[0], unlocks: [], ...over });

describe('campaign data', () => {
  it('5 chapters x 5 missions with valid squads, zones and kit', () => {
    expect(CHAPTERS).toHaveLength(5);
    expect(MISSIONS).toHaveLength(25);
    expect(new Set(MISSIONS.map((m) => m.id)).size).toBe(25);
    for (const m of MISSIONS) {
      expect(m.allies.length + 1).toBeLessThanOrEqual(5);
      expect(m.enemies.length).toBeGreaterThanOrEqual(1);
      expect(m.enemies.length).toBeLessThanOrEqual(5);
      expect(m.par).toBeLessThanOrEqual(m.timeLimit);
      expect(OUTDOOR_MAPS, `${m.id} is fought on a real-world map`).toContain(m.map);
      if (m.objective.kind === 'hold') { const z = m.objective.zone; expect(mapById(m.map).zones.some((x) => x.id === z), m.id).toBe(true); }
      if (m.objective.kind === 'survive') expect(m.timeLimit).toBeGreaterThan(m.objective.seconds);
      if (m.objective.kind === 'kills' && m.objective.target) { const t = m.objective.target; expect(m.enemies.some((e) => e.name === t), m.id).toBe(true); }
      for (const v of Object.values(m.forced ?? {})) expect(ALL_ITEMS).toContain(v);
    }
  });

  it('every weapon, power and gear unlocks exactly once, before any mission requires it', () => {
    const seen = new Set<string>(STORY_START);
    for (const m of MISSIONS) {
      for (const v of Object.values(m.forced ?? {})) expect(seen.has(v) || m.unlocks.includes(v as UnlockId), `${m.id} forces ${v}`).toBe(true);
      for (const u of m.unlocks) { expect(seen.has(u), `${u} unlocked twice`).toBe(false); seen.add(u); }
    }
    for (const item of ALL_ITEMS) expect(seen.has(item), item).toBe(true);
  });

  it('campaign difficulty shifts enemy skill within bounds', () => {
    expect(shiftDifficulty('normal', -1)).toBe('easy');
    expect(shiftDifficulty('easy', -1)).toBe('easy');
    expect(shiftDifficulty('elite', 1)).toBe('elite');
    const m = MISSIONS.find((x) => x.id === '5-5')!;
    const game = new Game(NEXUS_09, missionConfig(m), 1);
    populateMission(game, new BotManager(game, 1), m, { name: 'You', controller: 'human' }, -1);
    expect(game.players.filter((p) => p.team === 1).every((p) => p.difficulty !== 'elite')).toBe(true);
    // allies keep the difficulty the mission gives them; only enemies shift
    expect(game.players.filter((p) => p.team === 0 && p.controller === 'bot').map((p) => p.difficulty)).toEqual(m.allies.map((a) => a.diff));
  });
});

describe('mission runner', () => {
  it('builds asymmetric squads and gives named bosses their fixed loadout', () => {
    const m = MISSIONS.find((x) => x.id === '3-3')!;
    const { game } = setup(m);
    expect(game.players.filter((p) => p.team === 0)).toHaveLength(1);
    const wraith = game.players.find((p) => p.name === 'Wraith')!;
    expect(wraith.team).toBe(1);
    expect(wraith.loadout.primary).toBe('ls3');
    expect(wraith.loadout.e).toBe('shroud');
  });

  it('kill objectives count only your kills with the required source, then end the match', () => {
    const m = mission({ allies: [{ diff: 'easy' }], enemies: [{ diff: 'easy' }, { diff: 'easy' }], objective: { kind: 'kills', count: 2, src: ['p4'] } });
    const { game, you, run, step, hit } = setup(m);
    const ally = game.players.find((p) => p.team === 0 && p.id !== you.id)!;
    const [e1, e2] = game.players.filter((p) => p.team === 1);
    hit(e1, you.id, 'vk7'); step();
    hit(e2, ally.id, 'p4'); step();
    expect(run.progress.value).toBe(0); // wrong weapon, then not your kill
    for (let i = 0; i < 30 * 6 && !run.progress.done; i++) {
      const t = game.players.find((p) => p.team === 1 && p.alive);
      if (t) { t.spawnProtect = 0; hit(t, you.id, 'p4'); }
      step();
    }
    expect(run.progress.won).toBe(true);
    expect(game.mode.phase).toBe('ended');
    expect(game.mode.endReason).toBe('mission');
    expect(game.mode.winner).toBe(0);
    expect(run.progress.stars).toBe(3);
  });

  it('ability objectives count enemies you hit with the ability and then finish (VOLT-tagged kills)', () => {
    const m = mission({ allies: [{ diff: 'easy' }], enemies: [{ diff: 'easy' }, { diff: 'easy' }, { diff: 'easy' }], objective: { kind: 'kills', count: 2, src: ['volt', 'storm'] } });
    const { game, you, run, step, hit } = setup(m);
    const ally = game.players.find((p) => p.team === 0 && p.id !== you.id)!;
    const [e1, e2, e3] = game.players.filter((p) => p.team === 1);
    const shock = (t: Player) => { game.damage(t, 10, you.id, false, 'volt'); run.step(0); };
    hit(e1, you.id, 'vk7'); step();
    expect(run.progress.value).toBe(0); // never shocked: does not count
    shock(e2); step(30); hit(e2, you.id, 'vk7'); step();
    expect(run.progress.value).toBe(1); // shocked 1s ago, finished with the rifle
    shock(e3); step(30 * 8); e3.spawnProtect = 0; hit(e3, ally.id, 'vk7'); step();
    expect(run.progress.value).toBe(1); // tag expired
    const t = game.players.find((p) => p.team === 1 && p.alive)!;
    t.spawnProtect = 0; shock(t); step(10); hit(t, ally.id, 'vk7'); step();
    expect(run.progress.value).toBe(2); // ally finished an enemy you shocked
    expect(run.progress.won).toBe(true);
  });

  it('a VOLT fired at an enemy in the open hits and damages them in the real sim', () => {
    const m = mission({ allies: [], enemies: [{ diff: 'easy' }], forced: { q: 'volt' }, objective: { kind: 'kills', count: 2, src: ['volt'] } });
    const { game, bots, you, step } = setup(m);
    const foe = game.players.find((p) => p.team === 1)!;
    bots.loadoutOverrides.clear();
    foe.controller = 'human'; // stand still
    you.loadout.q = 'volt';
    // put both in the open on the same floor, 10m apart, you facing the foe
    const sp = NEXUS_09.spawns.find((s) => s.team === 0)!;
    you.pos.x = sp.pos.x; you.pos.z = sp.pos.z; you.pos.y = sp.pos.y;
    foe.pos.x = sp.pos.x - Math.sin(sp.yaw) * 10; foe.pos.y = sp.pos.y; foe.pos.z = sp.pos.z - Math.cos(sp.yaw) * 10;
    you.vel.x = you.vel.y = you.vel.z = 0; foe.vel.x = foe.vel.y = foe.vel.z = 0;
    const yaw = Math.atan2(-(foe.pos.x - you.pos.x), -(foe.pos.z - you.pos.z));
    const hp = foe.health;
    game.setInput(foe.id, { ...emptyInput(), seq: 1, yaw: foe.yaw });
    game.setInput(you.id, { ...emptyInput(), seq: 1, yaw, volt: true });
    const hits: number[] = [];
    for (let i = 0; i < 30; i++) {
      step();
      for (const e of game.events) if (e.t === 'hit' && e.src === 'volt' && e.target === foe.id) hits.push(e.dmg);
      game.setInput(you.id, { ...emptyInput(), seq: 2 + i, yaw });
    }
    expect(hits.length).toBeGreaterThan(0);
    expect(foe.health).toBeLessThanOrEqual(hp - POWERS.volt.directDamage + 1);
  });

  it('target objectives count kills of the named enemy by your team', () => {
    const m = mission({ allies: [{ diff: 'easy' }], enemies: [{ name: 'Boss', diff: 'easy' }, { diff: 'easy' }], objective: { kind: 'kills', count: 1, target: 'Boss' } });
    const { game, you, run, step, hit } = setup(m);
    const ally = game.players.find((p) => p.team === 0 && p.id !== you.id)!;
    hit(game.players.find((p) => p.team === 1 && p.name !== 'Boss')!, you.id, 'vk7'); step();
    expect(run.progress.value).toBe(0);
    hit(game.players.find((p) => p.name === 'Boss')!, ally.id, 'vk7'); step();
    expect(run.progress.won).toBe(true);
  });

  it('running out of lives fails the mission and the enemy wins', () => {
    const m = mission({ enemies: [{ diff: 'easy' }], lives: 2, objective: { kind: 'kills', count: 5 } });
    const { game, you, run, step, hit } = setup(m);
    const enemy = game.players.find((p) => p.team === 1)!;
    hit(you, enemy.id, 'vk7'); step();
    expect(run.progress.done).toBe(false);
    for (let i = 0; i < 30 * 6 && !you.alive; i++) step();
    you.spawnProtect = 0;
    hit(you, enemy.id, 'vk7'); step();
    expect(run.progress.done).toBe(true);
    expect(run.progress.won).toBe(false);
    expect(run.progress.failReason).toBe('Out of lives');
    expect(game.mode.winner).toBe(1);
  });

  it('survive objectives are won by staying in the fight long enough', () => {
    const m = mission({ enemies: [{ diff: 'easy' }], objective: { kind: 'survive', seconds: 2 }, timeLimit: 10, par: 10 });
    const { run, step } = setup(m);
    step(30);
    expect(run.progress.done).toBe(false);
    step(40);
    expect(run.progress.won).toBe(true);
  });

  it('hold objectives only progress while your team holds the zone uncontested', () => {
    const m = mission({ map: 'nexus09', enemies: [{ diff: 'easy' }], objective: { kind: 'hold', zone: 'cham_s', seconds: 1 } });
    const { game, you, run, step, hit } = setup(m);
    const enemy = game.players.find((p) => p.team === 1)!;
    const z = NEXUS_09.zones.find((x) => x.id === 'cham_s')!;
    const place = (p: typeof you, x: number) => { p.pos.x = x; p.pos.z = (z.min[1] + z.max[1]) / 2; p.pos.y = 0; p.vel.x = p.vel.y = p.vel.z = 0; };
    place(you, -5); place(enemy, 5);
    step(); expect(run.progress.zoneState).toBe('contested');
    step(20); place(you, -5); place(enemy, 5);
    expect(run.progress.value).toBe(0);
    enemy.pos.z = 40; // enemy leaves the zone
    for (let i = 0; i < 45 && !run.progress.done; i++) { place(you, -5); step(); }
    expect(run.progress.won).toBe(true);
  });

  it('team-score objectives end through the normal score limit', () => {
    const m = mission({ enemies: [{ diff: 'easy' }], objective: { kind: 'teamScore', count: 2 } });
    const { game, you, run, step, hit } = setup(m);
    expect(game.mode.cfg.scoreLimit).toBe(2);
    for (let i = 0; i < 30 * 8 && !run.progress.done; i++) {
      const t = game.players.find((p) => p.team === 1 && p.alive);
      if (t) { t.spawnProtect = 0; hit(t, you.id, 'vk7'); }
      step();
    }
    expect(run.progress.won).toBe(true);
    expect(game.mode.endReason).toBe('score');
  });
});

describe('campaign unlocks vs multiplayer', () => {
  beforeAll(() => {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
    };
  });

  it('multiplayer offers everything; the campaign limits the loadout to story unlocks', async () => {
    const { Progress } = await import('../src/client/progress');
    const pr = new Progress();
    pr.setLoadout({ primary: 'ls3', secondary: 'hx2', q: 'mine', e: 'shroud', gear: 'stim' });
    expect(pr.loadout.primary).toBe('ls3'); // nothing to buy for multiplayer
    pr.setStoryLoadout({ primary: 'ls3', secondary: 'hx2', q: 'mine', e: 'shroud', gear: 'stim' });
    expect(pr.storyLoadoutFor()).toEqual({ primary: 'vk7', secondary: 'knife', q: 'volt', e: 'gravity', gear: 'mags' });
    // a mission's kit applies on top
    expect(pr.storyLoadoutFor(MISSIONS[1]).secondary).toBe('p4');
    expect(pr.missionOpen(MISSIONS[1])).toBe(false);
    const r = pr.completeMission(MISSIONS[0], true, 3);
    expect(r.first).toBe(true);
    expect(r.newUnlocks).toEqual(['p4']);
    expect(pr.storyUnlocks.has('p4')).toBe(true);
    expect(pr.missionOpen(MISSIONS[1])).toBe(true);
    // replays pay 25% and grant nothing new
    const again = pr.completeMission(MISSIONS[0], true, 1);
    expect(again.first).toBe(false);
    expect(again.credits).toBe(Math.round(MISSIONS[0].credits * 0.25));
    expect(pr.p.story['1-1']).toBe(3); // best stars kept
    // campaign cosmetics cannot be bought
    expect(pr.buy('skin', 'relic')).toMatch(/story/i);
  });
});
