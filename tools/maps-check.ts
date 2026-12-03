// Headless check of every map (dev tool: npx tsx tools/maps-check.ts [mapId] [teamSize]):
// nav reachability, zones / stations / tactical points on the graph, then a full bot match.
import { BotManager } from '../src/shared/ai/botManager';
import { botName, PERSONALITIES } from '../src/shared/ai/profiles';
import { PLAYER } from '../src/shared/config';
import { MAP_IDS, MAPS, type MapId } from '../src/shared/map/index';
import { NavGrid } from '../src/shared/nav/navgrid';
import { Pathfinder } from '../src/shared/nav/pathfinder';
import { Game } from '../src/shared/sim/game';
import { teamClashConfig } from '../src/shared/sim/teamclash';
import { World } from '../src/shared/world/world';

const size = Number(process.argv[3] ?? 4);
for (const id of (process.argv[2] ? [process.argv[2]] : MAP_IDS) as MapId[]) {
  const map = MAPS[id];
  const t0 = performance.now();
  const world = new World(map), nav = new NavGrid(world), pf = new Pathfinder(nav);
  const navMs = performance.now() - t0;
  const node = (p: { x: number; y: number; z: number }) => nav.nearest(p);
  const s0 = node(map.spawns.find((s) => s.team === 0)!.pos), s1 = node(map.spawns.find((s) => s.team === 1)!.pos);
  const problems: string[] = [];
  if (!pf.find(s0, s1, undefined, 80000)) problems.push('spawn->enemy spawn unreachable');
  for (const p of [...map.ammoStations, ...map.tacticalPoints.map((t) => t.pos), ...map.spawns.map((s) => s.pos)]) {
    const n = node(p);
    if (n < 0 || Math.hypot(nav.x[n] - p.x, nav.z[n] - p.z) > 1.5 || Math.abs(nav.y[n] - p.y) > 0.8) problems.push(`off-graph point ${p.x},${p.y},${p.z}`);
    else if (!pf.find(s0, n, undefined, 80000)) problems.push(`unreachable point ${p.x},${p.y},${p.z}`);
  }
  for (const z of map.zones) {
    let n = 0;
    for (let i = 0; i < nav.count; i++) if (nav.x[i] >= z.min[0] && nav.x[i] <= z.max[0] && nav.z[i] >= z.min[1] && nav.z[i] <= z.max[1] && nav.y[i] >= z.yMin && nav.y[i] <= z.yMax) n++;
    if (n < 4) problems.push(`zone ${z.id} has ${n} nav nodes`);
  }
  let inside = 0;
  for (let i = 0; i < nav.count; i++) if (world.overlaps(nav.x[i], nav.z[i], PLAYER.radius - 0.1, nav.y[i] + PLAYER.stepHeight + 0.05, nav.y[i] + PLAYER.height - 0.1)) inside++;
  if (inside) problems.push(`${inside} nav nodes inside geometry`);
  // bot match
  const cfg = teamClashConfig(size, { timeLimit: 240 });
  const game = new Game(map, cfg, 9, nav);
  for (let t = 0; t < 2; t++) for (let i = 0; i < size; i++) game.addPlayer({ name: botName(t * 5 + i), team: t, controller: 'bot', personality: PERSONALITIES[i % 4], difficulty: 'hard' });
  const bots = new BotManager(game, 4);
  const falls: Record<string, number> = {}; let kills = 0;
  const still = new Map<number, { x: number; z: number; t: number }>(); let stuck = 0;
  for (let i = 0; i < (cfg.timeLimit + 60) * 30 && game.mode.phase !== 'ended'; i++) {
    bots.update(); game.step();
    for (const e of game.events) if (e.t === 'kill') { kills++; if (e.src === 'fall' || e.src === 'plasma') falls[e.src] = (falls[e.src] ?? 0) + 1; }
    if (i % 30 === 0 && game.mode.phase === 'live') for (const p of game.players) {
      const s = still.get(p.id);
      if (!p.alive) { still.delete(p.id); continue; }
      if (!s || Math.hypot(s.x - p.pos.x, s.z - p.pos.z) > 1.5) still.set(p.id, { x: p.pos.x, z: p.pos.z, t: game.time });
      else if (game.time - s.t > 12) { stuck++; still.set(p.id, { x: p.pos.x, z: p.pos.z, t: game.time }); }
    }
  }
  console.log(`${id.padEnd(8)} nav=${nav.count} nodes ${navMs.toFixed(0)}ms | ${problems.length ? 'PROBLEMS: ' + problems.join('; ') : 'layout ok'}\n         match: ${game.mode.phase} ${game.mode.endReason} scores=${game.mode.scores} t=${game.time.toFixed(0)}s kills=${kills} hazard/fall=${JSON.stringify(falls)} stuck>12s=${stuck} thruWalls=${game.diag.shotsThroughWalls}`);
}
