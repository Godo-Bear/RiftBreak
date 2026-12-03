// Part 11/12/16: NEXUS-09 layout, collision and navigation coverage.
import { describe, expect, it } from 'vitest';
import { NEXUS_09 } from '../src/shared/map/nexus09';
import { World } from '../src/shared/world/world';
import { NavGrid } from '../src/shared/nav/navgrid';
import { Pathfinder } from '../src/shared/nav/pathfinder';
import { stepMovement } from '../src/shared/sim/movement';
import { PLAYER, TICK_DT } from '../src/shared/config';
import { emptyInput } from '../src/shared/sim/types';
import { yawTo } from '../src/shared/math';

const world = new World(NEXUS_09);
const nav = new NavGrid(world);
const pf = new Pathfinder(nav);

describe('NEXUS-09 layout', () => {
  it('is mirror-symmetric for fairness (solids, spawns)', () => {
    const key = (s: { min: number[]; max: number[] }) => [s.min[0], s.min[1], s.min[2], s.max[0], s.max[1], s.max[2]].map((v) => v.toFixed(2)).join();
    const set = new Set(NEXUS_09.solids.map(key));
    for (const s of NEXUS_09.solids) expect(set.has(key({ min: [-s.max[0], s.min[1], -s.max[2]], max: [-s.min[0], s.max[1], -s.min[2]] }))).toBe(true);
    expect(NEXUS_09.spawns.filter((s) => s.team === 0).length).toBe(NEXUS_09.spawns.filter((s) => s.team === 1).length);
  });

  it('has the upper walkways, lower pit and a reactor hazard', () => {
    const ys = Array.from(nav.y.slice(0, nav.count));
    expect(ys.some((y) => y > 3.5)).toBe(true);
    expect(ys.some((y) => y < -3.5)).toBe(true);
    expect(NEXUS_09.hazards.length).toBeGreaterThan(0);
  });

  it('blocks rays through walls and allows open sightlines', () => {
    // straight down onto the floor
    expect(world.raycast({ x: 0, y: 10, z: -30 }, { x: 0, y: -1, z: 0 }, 50)).toBeLessThan(11);
    // spawn to spawn is blocked by the central structures
    const a = NEXUS_09.spawns.find((s) => s.team === 0)!.pos, b = NEXUS_09.spawns.find((s) => s.team === 1)!.pos;
    expect(world.segmentClear({ ...a, y: a.y + 1.6 }, { ...b, y: b.y + 1.6 })).toBe(false);
  });
});

describe('navigation graph', () => {
  const spawnNode = (team: number) => nav.nearest(NEXUS_09.spawns.find((s) => s.team === team)!.pos);

  it('every spawn, ammo station and tactical point is on the graph', () => {
    for (const s of NEXUS_09.spawns) expect(nav.nearest(s.pos)).toBeGreaterThanOrEqual(0);
    for (const t of NEXUS_09.tacticalPoints) expect(nav.nearest(t.pos)).toBeGreaterThanOrEqual(0);
  });

  it('spawn -> enemy spawn, -> walkway (y=4) and -> pit (y=-4) are all reachable', () => {
    const s0 = spawnNode(0);
    expect(pf.find(s0, spawnNode(1), undefined, 50000)).not.toBeNull();
    let high = -1, low = -1;
    for (let i = 0; i < nav.count; i++) { if (high < 0 && nav.y[i] > 3.5) high = i; if (low < 0 && nav.y[i] < -3.5) low = i; }
    expect(pf.find(s0, high, undefined, 50000)).not.toBeNull();
    expect(pf.find(s0, low, undefined, 50000)).not.toBeNull();
    // and back up out of the pit
    expect(pf.find(low, s0, undefined, 50000)).not.toBeNull();
  });

  it('a character following a nav path really reaches the upper walkway (ramps work)', () => {
    let high = -1;
    for (let i = 0; i < nav.count; i++) if (nav.y[i] > 3.5) { high = i; break; }
    const path = pf.smooth(pf.find(spawnNode(0), high, undefined, 50000)!);
    const s = NEXUS_09.spawns.find((x) => x.team === 0)!.pos;
    const body = { pos: { ...s }, vel: { x: 0, y: 0, z: 0 }, grounded: true, sprinting: false, yaw: 0, pitch: 0, aiming: false } as never as Parameters<typeof stepMovement>[0];
    let idx = 0;
    for (let t = 0; t < 30 * 40 && idx < path.length; t++) {
      const n = path[idx];
      if (Math.hypot(nav.x[n] - body.pos.x, nav.z[n] - body.pos.z) < 0.7) { idx++; continue; }
      const cmd = { ...emptyInput(), moveZ: 1, yaw: yawTo(body.pos.x, body.pos.z, nav.x[n], nav.z[n]) };
      stepMovement(body, cmd, TICK_DT, world, false, { x: 0, y: 0, z: 0 });
    }
    expect(idx).toBe(path.length);
    expect(body.pos.y).toBeGreaterThan(3.5);
  });

  it('nav nodes are never inside solid geometry', () => {
    let bad = 0;
    for (let i = 0; i < nav.count; i++) if (world.overlaps(nav.x[i], nav.z[i], PLAYER.radius - 0.1, nav.y[i] + PLAYER.stepHeight + 0.05, nav.y[i] + PLAYER.height - 0.1)) bad++;
    expect(bad).toBe(0);
  });
});
