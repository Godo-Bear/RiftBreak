import type { MapDef, SolidDef, RampDef, ZoneDef, TacticalPointDef, LightDef, SolidKind } from './types';
import { v3 } from '../math';

/**
 * NEXUS-09 - classified research facility.
 *
 * Layout (top-down, +Z = north, team 0 VANGUARD spawns south, team 1 SPECTRE north):
 *
 *   [ north base (SPECTRE) ................................ ]
 *   [W corridor] | [ central chamber                    ] | [E corridor]
 *                |  W walkway(y=4) == bridge(y=4) == E walkway          |
 *                |        lower pit (y=-4) + reactor                    |
 *   [ south base (VANGUARD) ............................... ]
 *
 * The map is mirror-symmetric in X and Z so neither team has an advantage.
 */

const solids: SolidDef[] = [];
const ramps: RampDef[] = [];

function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: SolidKind, style?: string) {
  solids.push({ min: [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], max: [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)], kind, style });
}
/** Box centred on (x,z) standing on height y. */
function prop(x: number, z: number, w: number, h: number, d: number, kind: SolidKind, style: string, y = 0) {
  box(x - w / 2, y, z - d / 2, x + w / 2, y + h, z + d / 2, kind, style);
}
/** Add a prop mirrored into all four quadrants (or two if on an axis). */
function prop4(x: number, z: number, w: number, h: number, d: number, kind: SolidKind, style: string, y = 0) {
  const seen = new Set<string>();
  for (const sx of [1, -1]) for (const sz of [1, -1]) {
    const k = `${sx * x},${sz * z}`;
    if (seen.has(k)) continue; seen.add(k);
    prop(sx * x, sz * z, w, h, d, kind, style, y);
  }
}

// ---------------------------------------------------------------- floors
const OUT_X = 35, OUT_Z = 46;
box(-OUT_X, -6, 10, OUT_X, 0, OUT_Z, 'floor');
box(-OUT_X, -6, -OUT_Z, OUT_X, 0, -10, 'floor');
box(-OUT_X, -6, -10, -14, 0, 10, 'floor');
box(14, -6, -10, OUT_X, 0, 10, 'floor');
// lower pit floor
box(-14, -7, -10, 14, -4, 10, 'floor', 'pit');

// ---------------------------------------------------------------- perimeter walls
const WH = 12;
box(-OUT_X - 1, -6, -OUT_Z - 1, OUT_X + 1, WH, -OUT_Z, 'wall', 'outer');
box(-OUT_X - 1, -6, OUT_Z, OUT_X + 1, WH, OUT_Z + 1, 'wall', 'outer');
box(-OUT_X - 1, -6, -OUT_Z, -OUT_X, WH, OUT_Z, 'wall', 'outer');
box(OUT_X, -6, -OUT_Z, OUT_X + 1, WH, OUT_Z, 'wall', 'outer');

// ---------------------------------------------------------------- separators
const SEP_H = 10;
for (const sx of [-1, 1]) {
  // chamber <-> corridor walls (x in 24..28) with three doorways at z = -18, 0, 18
  const x0 = sx * 24, x1 = sx * 28;
  const doors: [number, number][] = [[-20, -16], [-2, 2], [16, 20]];
  let z = -24;
  for (const [d0, d1] of doors) {
    box(x0, 0, z, x1, SEP_H, d0, 'wall', 'separator');
    box(x0, 3.4, d0, x1, SEP_H, d1, 'wall', 'lintel');
    z = d1;
  }
  box(x0, 0, z, x1, SEP_H, 24, 'wall', 'separator');
}
for (const sz of [-1, 1]) {
  // chamber <-> base walls (z in 24..28) with openings at x = -14, 0, 14
  const z0 = sz * 24, z1 = sz * 28;
  const doors: [number, number][] = [[-16, -12], [-4, 4], [12, 16]];
  let x = -28;
  for (const [d0, d1] of doors) {
    box(x, 0, z0, d0, SEP_H, z1, 'wall', 'separator');
    box(d0, 4, z0, d1, SEP_H, z1, 'wall', 'lintel');
    x = d1;
  }
  box(x, 0, z0, 28, SEP_H, z1, 'wall', 'separator');
}

// ---------------------------------------------------------------- elevated walkways, landings, bridge
const DECK = 4, DECK_T = 0.4;
for (const sx of [-1, 1]) {
  box(sx * 24, DECK - DECK_T, -18, sx * 20.5, DECK, 18, 'walkway');   // side walkway
  box(sx * 20.5, DECK - DECK_T, -8, sx * 17, DECK, 8, 'walkway');     // landing
  // ramps up to the landing from the chamber floor
  ramps.push({ minX: Math.min(sx * 20.5, sx * 17), maxX: Math.max(sx * 20.5, sx * 17), minZ: -18, maxZ: -8, axis: 'z', y0: 0, y1: DECK });
  ramps.push({ minX: Math.min(sx * 20.5, sx * 17), maxX: Math.max(sx * 20.5, sx * 17), minZ: 8, maxZ: 18, axis: 'z', y0: DECK, y1: 0 });
  // walkway support pillars
  for (const pz of [-13, -5.5, 5.5, 13]) prop(sx * 22.25, pz, 1, DECK - DECK_T, 1, 'pillar', 'support');
}
box(-17, DECK - DECK_T, -1.75, 17, DECK, 1.75, 'walkway', 'bridge');
// bridge rails
box(-17, DECK, -1.9, 17, DECK + 1.05, -1.75, 'rail');
box(-17, DECK, 1.75, 17, DECK + 1.05, 1.9, 'rail');
// bridge supports standing in the pit
for (const sx of [-1, 1]) prop(sx * 8, 0, 1.2, DECK - DECK_T + 4, 1.2, 'pillar', 'support', -4);

// ---------------------------------------------------------------- pit ramps (four corners down to the lower level)
for (const sx of [-1, 1]) {
  const xa = sx * 14, xb = sx * 10.5;
  ramps.push({ minX: Math.min(xa, xb), maxX: Math.max(xa, xb), minZ: 0, maxZ: 10, axis: 'z', y0: -4, y1: 0 });
  ramps.push({ minX: Math.min(xa, xb), maxX: Math.max(xa, xb), minZ: -10, maxZ: 0, axis: 'z', y0: 0, y1: -4 });
}

// ---------------------------------------------------------------- reactor landmark
box(-2.2, -4, -2.2, 2.2, 2.6, 2.2, 'reactor');

// ---------------------------------------------------------------- cover
// chamber, main floor
prop4(0, 14, 6, 1.15, 1, 'coverLow', 'barrier');
prop4(7, 19, 2, 2.2, 2, 'cover', 'crate');
prop4(15, 20, 2.2, 1.3, 2, 'coverLow', 'crate');
prop4(15.5, 13, 1.5, 3, 1.5, 'cover', 'rack');
prop4(9, 13.5, 1.2, 2.4, 3, 'cover', 'rack');
// chamber flanks (beside the pit, x 14..24)
prop4(19, 3, 1.4, 2.2, 2.4, 'cover', 'crate');
// pit cover
prop4(7, 6.5, 2.4, 1.15, 1, 'coverLow', 'barrier', -4);
prop4(4, 8.3, 1.2, 2.2, 1.2, 'cover', 'crate', -4);
// walkway barriers
prop4(22.25, 10, 1.2, 1.1, 0.6, 'coverLow', 'barrier', DECK);
prop4(18.75, 4.5, 1.2, 1.1, 0.6, 'coverLow', 'barrier', DECK);
// corridors: staggered tall crates
for (const sx of [-1, 1]) {
  prop(sx * 33, -20, 2.4, 2.3, 2, 'cover', 'crate');
  prop(sx * 30, -9, 2.4, 2.3, 2, 'cover', 'crate');
  prop(sx * 30, 9, 2.4, 2.3, 2, 'cover', 'crate');
  prop(sx * 33, 20, 2.4, 2.3, 2, 'cover', 'crate');
  prop(sx * 33.3, 0, 1.4, 1.2, 4, 'coverLow', 'crate');
}
// bases
for (const sz of [-1, 1]) {
  prop(-9, sz * 33, 3, 2.2, 1.5, 'cover', 'crate');
  prop(9, sz * 33, 3, 2.2, 1.5, 'cover', 'crate');
  prop(0, sz * 36, 5, 1.2, 1, 'coverLow', 'barrier');
  prop(-22, sz * 32, 2, 2.2, 2, 'cover', 'rack');
  prop(22, sz * 32, 2, 2.2, 2, 'cover', 'rack');
}

// ---------------------------------------------------------------- zones
const zones: ZoneDef[] = [
  { id: 'base_s', name: 'Vanguard Staging', min: [-35, -46], max: [35, -28], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 0 },
  { id: 'base_n', name: 'Spectre Staging', min: [-35, 28], max: [35, 46], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 1 },
  { id: 'corr_w', name: 'West Corridor', min: [-35, -28], max: [-28, 28], yMin: -1, yMax: 3, kind: 'lane', importance: 0.45 },
  { id: 'corr_e', name: 'East Corridor', min: [28, -28], max: [35, 28], yMin: -1, yMax: 3, kind: 'lane', importance: 0.45 },
  { id: 'walk_w', name: 'West Walkway', min: [-24, -18], max: [-17, 18], yMin: 2.5, yMax: 6, kind: 'high', importance: 0.7 },
  { id: 'walk_e', name: 'East Walkway', min: [17, -18], max: [24, 18], yMin: 2.5, yMax: 6, kind: 'high', importance: 0.7 },
  { id: 'bridge', name: 'Reactor Bridge', min: [-17, -2], max: [17, 2], yMin: 3, yMax: 6, kind: 'high', importance: 0.8 },
  { id: 'pit', name: 'Reactor Pit', min: [-14, -10], max: [14, 10], yMin: -5, yMax: -1, kind: 'low', importance: 0.6 },
  { id: 'cham_s', name: 'South Chamber', min: [-24, -24], max: [24, -10], yMin: -1, yMax: 2.5, kind: 'center', importance: 0.55 },
  { id: 'cham_n', name: 'North Chamber', min: [-24, 10], max: [24, 24], yMin: -1, yMax: 2.5, kind: 'center', importance: 0.55 },
  { id: 'cham_w', name: 'West Chamber', min: [-24, -10], max: [-14, 10], yMin: -1, yMax: 2.5, kind: 'center', importance: 0.5 },
  { id: 'cham_e', name: 'East Chamber', min: [14, -10], max: [24, 10], yMin: -1, yMax: 2.5, kind: 'center', importance: 0.5 },
];

// ---------------------------------------------------------------- tactical points (mirrored per team)
const tacticalPoints: TacticalPointDef[] = [];
for (const team of [0, 1]) {
  const s = team === 0 ? -1 : 1; // team 0 lives at negative z
  const face = team === 0 ? Math.PI : 0; // yaw facing the enemy side
  tacticalPoints.push(
    { pos: v3(0, 0, s * 15), type: 'hold', team, facingYaw: face },
    { pos: v3(-8, 0, s * 20.5), type: 'hold', team, facingYaw: face },
    { pos: v3(8, 0, s * 20.5), type: 'hold', team, facingYaw: face },
    { pos: v3(-22.25, DECK, s * 8.5), type: 'overwatch', team, facingYaw: face },
    { pos: v3(22.25, DECK, s * 8.5), type: 'overwatch', team, facingYaw: face },
    { pos: v3(-31.5, 0, s * 14), type: 'flank', team },
    { pos: v3(31.5, 0, s * 14), type: 'flank', team },
  );
}
tacticalPoints.push({ pos: v3(0, DECK, 0), type: 'overwatch' }, { pos: v3(-11, -4, 0), type: 'hold' }, { pos: v3(11, -4, 0), type: 'hold' });

// ---------------------------------------------------------------- lighting (kept small for mobile)
const BLUE = 0x2fa8ff, ORANGE = 0xff7a1a;
const lights: LightDef[] = [
  { pos: v3(0, 4, 0), color: 0x7fdcff, intensity: 60, distance: 26 }, // reactor glow
  { pos: v3(0, 7, -18), color: BLUE, intensity: 40, distance: 30 },
  { pos: v3(0, 7, 18), color: ORANGE, intensity: 40, distance: 30 },
  { pos: v3(-31.5, 5, 0), color: BLUE, intensity: 25, distance: 26 },
  { pos: v3(31.5, 5, 0), color: ORANGE, intensity: 25, distance: 26 },
  { pos: v3(0, 6, -38), color: BLUE, intensity: 35, distance: 32 },
  { pos: v3(0, 6, 38), color: ORANGE, intensity: 35, distance: 32 },
];

const spawns = [
  ...[-20, -8, 8, 20, -30, 30].map((x) => ({ team: 0, pos: v3(x, 0, -41), yaw: Math.PI })),
  ...[-20, -8, 8, 20, -30, 30].map((x) => ({ team: 1, pos: v3(x, 0, 41), yaw: 0 })),
];

export const NEXUS_09: MapDef = {
  id: 'nexus09',
  name: 'NEXUS-09',
  description: 'Classified research facility built around an unstable rift reactor.',
  bounds: { minX: -OUT_X, maxX: OUT_X, minZ: -OUT_Z, maxZ: OUT_Z },
  killY: -20,
  solids,
  ramps,
  zones,
  spawns,
  hazards: [{ kind: 'plasma', center: v3(0, -4, 0), radius: 4.8, yMin: -4.5, yMax: -2.5, dps: 35 }],
  lights,
  ammoStations: [v3(-31.5, 0, -2.5), v3(31.5, 0, 2.5), v3(-14, 0, -38), v3(14, 0, 38)],
  tacticalPoints,
  reactor: { pos: v3(0, -4, 0), radius: 2.2, height: 6.6, style: 'reactor' },
  theme: { background: 0x070b11, fog: 0x070b11, fogDensity: 0.009, floor: 0xb8c2cc, wall: 0xd0d8e0, neutral: 0x7fe3ff, hazard: 0x38c8ff, sky: 'ceiling' , style: 'lab' },
  screens: [{ pos: v3(0, 6.8, -23.9), rotY: 0, team: 0 }, { pos: v3(0, 6.8, 23.9), rotY: Math.PI, team: 1 }, { pos: v3(-24.02, 6.8, 9), rotY: Math.PI / 2, team: 2 }, { pos: v3(24.02, 6.8, -9), rotY: -Math.PI / 2, team: 2 }],
};
