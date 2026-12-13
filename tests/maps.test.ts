import { describe, expect, it } from 'vitest';
import { BotManager } from '../src/shared/ai/botManager';
import { botName, PERSONALITIES } from '../src/shared/ai/profiles';
import { PLAYER } from '../src/shared/config';
import { Lobby } from '../src/shared/match/lobby';
import { mapsForSize } from '../src/shared/match/matchmaker';
import { isMapId, MAP_IDS, MAPS, mapById, OUTDOOR_MAPS } from '../src/shared/map/index';
import { NavGrid } from '../src/shared/nav/navgrid';
import { Pathfinder } from '../src/shared/nav/pathfinder';
import { Game } from '../src/shared/sim/game';
import { teamClashConfig } from '../src/shared/sim/teamclash';
import { MISSIONS } from '../src/shared/story/campaign';
import { missionZone } from '../src/shared/story/mission';
import { World } from '../src/shared/world/world';

describe('maps', () => {
  it('registry: ids match and unknown ids fall back to NEXUS-09', () => {
    for (const id of MAP_IDS) expect(MAPS[id].id).toBe(id);
    expect(mapById('nope').id).toBe('nexus09');
    expect(isMapId('helix')).toBe(true);
    expect(isMapId('random')).toBe(false);
  });

  for (const id of MAP_IDS) {
    describe(id, () => {
      const map = MAPS[id];
      const world = new World(map), nav = new NavGrid(world), pf = new Pathfinder(nav);
      const s0 = nav.nearest(map.spawns.find((s) => s.team === 0)!.pos);

      it('is mirror-symmetric in spawns and has enough for 5v5', () => {
        for (const t of [0, 1]) expect(map.spawns.filter((s) => s.team === t).length).toBeGreaterThanOrEqual(5);
        const a = map.spawns.filter((s) => s.team === 0).map((s) => `${s.pos.x},${-s.pos.z}`).sort();
        const b = map.spawns.filter((s) => s.team === 1).map((s) => `${s.pos.x},${s.pos.z}`).sort();
        expect(a).toEqual(b);
      });

      it('every spawn, station and tactical point is on the nav graph and reachable', () => {
        for (const p of [...map.ammoStations, ...map.tacticalPoints.map((t) => t.pos), ...map.spawns.map((s) => s.pos)]) {
          const n = nav.nearest(p);
          expect(n, `${p.x},${p.y},${p.z}`).toBeGreaterThanOrEqual(0);
          expect(Math.hypot(nav.x[n] - p.x, nav.z[n] - p.z)).toBeLessThan(1.5);
          expect(Math.abs(nav.y[n] - p.y)).toBeLessThan(0.8);
          expect(pf.find(s0, n, undefined, 80000), `path to ${p.x},${p.y},${p.z}`).toBeTruthy();
        }
      });

      it('every zone has walkable nodes and no node is inside geometry', () => {
        for (const z of map.zones) {
          let n = 0;
          for (let i = 0; i < nav.count; i++) if (nav.x[i] >= z.min[0] && nav.x[i] <= z.max[0] && nav.z[i] >= z.min[1] && nav.z[i] <= z.max[1] && nav.y[i] >= z.yMin && nav.y[i] <= z.yMax) n++;
          expect(n, z.id).toBeGreaterThanOrEqual(4);
        }
        let inside = 0;
        for (let i = 0; i < nav.count; i++) if (world.overlaps(nav.x[i], nav.z[i], PLAYER.radius - 0.1, nav.y[i] + PLAYER.stepHeight + 0.05, nav.y[i] + PLAYER.height - 0.1)) inside++;
        expect(inside).toBe(0);
      });

      it('every visible liquid surface is covered by a damaging hazard (what you see is what hurts)', () => {
        for (const l of map.liquids ?? []) {
          for (let x = l.min[0] + 0.1; x <= l.max[0] - 0.1; x += 0.1) for (let z = l.min[1] + 0.1; z <= l.max[1] - 0.1; z += 0.1) {
            const hit = map.hazards.some((h) => Math.hypot(x - h.center.x, z - h.center.z) <= h.radius && l.y >= h.yMin && l.y <= h.yMax);
            expect(hit, `${x.toFixed(1)},${z.toFixed(1)}`).toBe(true);
          }
        }
      });

      it('a 3v3 hard-bot match plays to a result without stuck bots or shots through walls', () => {
        const cfg = teamClashConfig(3, { timeLimit: 150 });
        const game = new Game(map, cfg, 7, nav);
        for (let t = 0; t < 2; t++) for (let i = 0; i < 3; i++) game.addPlayer({ name: botName(t * 5 + i), team: t, controller: 'bot', personality: PERSONALITIES[i % 4], difficulty: 'hard' });
        const bots = new BotManager(game, 4);
        let kills = 0;
        for (let i = 0; i < (cfg.timeLimit + 60) * 30 && game.mode.phase !== 'ended'; i++) {
          bots.update(); game.step();
          for (const e of game.events) if (e.t === 'kill') kills++;
        }
        expect(game.mode.phase).toBe('ended');
        expect(kills).toBeGreaterThan(5);
        expect(game.diag.shotsThroughWalls).toBe(0);
      }, 60000);
    });
  }

  it('lobby map choice reaches the match plan; random picks from the real-world rotation', () => {
    const l = new Lobby('ABCD', 'h', 'Host', 2);
    expect(l.configure('h', { map: 'cryo7' })).toBeNull();
    expect((l.start('h') as { map: string }).map).toBe('cryo7');
    l.configure('h', { map: 'random', teamSize: 5 });
    for (let i = 0; i < 20; i++) expect(OUTDOOR_MAPS).toContain((l.start('h') as { map: string }).map);
    for (const n of [1, 3, 5]) expect(mapsForSize(n)).toEqual(OUTDOOR_MAPS);
    expect(MAP_IDS).toEqual(expect.arrayContaining(['nexus09', 'cryo7', 'helix', 'foundry'])); // still selectable by name
  });

  it('story missions are fought on the real-world maps, with hold zones that exist there', () => {
    for (const m of MISSIONS) {
      expect(mapById(m.map).id).toBe(m.map);
      expect(OUTDOOR_MAPS).toContain(m.map);
      if (m.objective.kind === 'hold') expect(missionZone(m), m.id).not.toBeNull();
    }
    expect(new Set(MISSIONS.map((m) => m.map))).toEqual(new Set(OUTDOOR_MAPS)); // every real-world map hosts missions
  });
});
