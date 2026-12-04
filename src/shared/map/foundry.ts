import { v3 } from '../math';
import { mapBuilder } from './builder';
import type { LightDef, MapDef, TacticalPointDef, ZoneDef } from './types';

/**
 * FOUNDRY - compact smelting works for close-quarters fights (best for 1v1 - 3v3).
 *
 *   [ north base (SPECTRE) ....................... ]
 *   [W corr]|  hall (north), gantry above (y=3.4) |[E corr]
 *   [W corr]|  ~~~ molten channel (y=-2) ~~~      |[E corr]   jump it, or cross on the two grates
 *   [W corr]|  hall (south), gantry above         |[E corr]
 *   [ south base (VANGUARD) ...................... ]
 */
const b = mapBuilder();
const { box, box4, prop, prop4, ramp4 } = b;
const OUT_X = 24, OUT_Z = 32, GANTRY = 3.4;

// ---------------------------------------------------------------- floors + molten channel
box(-OUT_X, -6, 2, OUT_X, 0, OUT_Z, 'floor');
box(-OUT_X, -6, -OUT_Z, OUT_X, 0, -2, 'floor');
box4(14, -6, 0, OUT_X, 0, 2, 'floor');
box(-14, -6, -2, 14, -2, 2, 'floor', 'pit');
ramp4(9, 14, -2, 2, 'x', -2, 0);
for (const x of [-4, 4]) box(x - 1.5, -0.3, -2, x + 1.5, 0, 2, 'walkway', 'bridge'); // grates

// ---------------------------------------------------------------- perimeter
const WH = 9;
box(-OUT_X - 1, -6, -OUT_Z - 1, OUT_X + 1, WH, -OUT_Z, 'wall', 'outer');
box(-OUT_X - 1, -6, OUT_Z, OUT_X + 1, WH, OUT_Z + 1, 'wall', 'outer');
box(-OUT_X - 1, -6, -OUT_Z, -OUT_X, WH, OUT_Z, 'wall', 'outer');
box(OUT_X, -6, -OUT_Z, OUT_X + 1, WH, OUT_Z, 'wall', 'outer');

// ---------------------------------------------------------------- hall <-> corridor walls (doors at z = -10, 0, 10)
for (const sx of [-1, 1]) {
  const x0 = sx * 14, x1 = sx * 16;
  const doors: [number, number][] = [[-12, -8], [-2, 2], [8, 12]];
  let z = -20;
  for (const [d0, d1] of doors) {
    box(x0, 0, z, x1, 7, d0, 'wall', 'separator');
    box(x0, 3.4, d0, x1, 7, d1, 'wall', 'lintel');
    z = d1;
  }
  box(x0, 0, z, x1, 7, 20, 'wall', 'separator');
}
// hall <-> base walls (doors at x = -8, 0, 8); the corridors stay open to the bases
for (const sz of [-1, 1]) {
  const z0 = sz * 20, z1 = sz * 22;
  const doors: [number, number][] = [[-10, -6], [-2, 2], [6, 10]];
  let x = -16;
  for (const [d0, d1] of doors) {
    box(x, 0, z0, d0, 7, z1, 'wall', 'separator');
    box(d0, 3.4, z0, d1, 7, z1, 'wall', 'lintel');
    x = d1;
  }
  box(x, 0, z0, 16, 7, z1, 'wall', 'separator');
}

// ---------------------------------------------------------------- gantries over each half of the hall
for (const sz of [-1, 1]) box(-12, GANTRY - 0.4, sz * 14, 12, GANTRY, sz * 17, 'walkway');
ramp4(9, 12, 6, 14, 'z', 0, GANTRY);
for (const sz of [-1, 1]) box(-9, GANTRY, sz * 13.85, 9, GANTRY + 1.05, sz * 14, 'rail');
prop4(0, 15.5, 0.8, GANTRY - 0.4, 0.8, 'pillar', 'support');

// ---------------------------------------------------------------- cover
prop4(6, 9, 2, 2.2, 2, 'cover', 'crate');
prop(0, 7, 4, 1.15, 1, 'coverLow', 'barrier'); prop(0, -7, 4, 1.15, 1, 'coverLow', 'barrier');
prop4(10, 4, 1.4, 1.2, 1.4, 'coverLow', 'crate');
prop4(3, 16.5, 1.4, 2.3, 1.4, 'cover', 'rack');
prop4(21, 6, 2, 2.3, 2, 'cover', 'crate');
prop4(18.5, 16, 1, 1.15, 3, 'coverLow', 'barrier');
for (const sz of [-1, 1]) {
  prop(-8, sz * 27, 3, 2.2, 1.5, 'cover', 'crate');
  prop(8, sz * 27, 3, 2.2, 1.5, 'cover', 'crate');
  prop(0, sz * 25, 4, 1.2, 1, 'coverLow', 'barrier');
  prop(-18, sz * 28, 2, 2.3, 2, 'cover', 'rack');
  prop(18, sz * 28, 2, 2.3, 2, 'cover', 'rack');
}

const zones: ZoneDef[] = [
  { id: 'base_s', name: 'Vanguard Loading Bay', min: [-24, -32], max: [24, -22], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 0 },
  { id: 'base_n', name: 'Spectre Loading Bay', min: [-24, 22], max: [24, 32], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 1 },
  { id: 'hall_s', name: 'South Casting Hall', min: [-14, -20], max: [14, -2], yMin: -1, yMax: 2.5, kind: 'center', importance: 0.6 },
  { id: 'hall_n', name: 'North Casting Hall', min: [-14, 2], max: [14, 20], yMin: -1, yMax: 2.5, kind: 'center', importance: 0.6 },
  { id: 'channel', name: 'Molten Channel', min: [-14, -2], max: [14, 2], yMin: -3, yMax: -0.5, kind: 'low', importance: 0.3 },
  { id: 'corr_w', name: 'West Furnace Row', min: [-24, -22], max: [-16, 22], yMin: -1, yMax: 3, kind: 'lane', importance: 0.45 },
  { id: 'corr_e', name: 'East Furnace Row', min: [16, -22], max: [24, 22], yMin: -1, yMax: 3, kind: 'lane', importance: 0.45 },
  { id: 'gantry_s', name: 'South Gantry', min: [-12, -17], max: [12, -14], yMin: 2.5, yMax: 5, kind: 'high', importance: 0.7 },
  { id: 'gantry_n', name: 'North Gantry', min: [-12, 14], max: [12, 17], yMin: 2.5, yMax: 5, kind: 'high', importance: 0.7 },
];

const tacticalPoints: TacticalPointDef[] = [];
for (const team of [0, 1]) {
  const s = team === 0 ? -1 : 1, face = team === 0 ? Math.PI : 0;
  tacticalPoints.push(
    { pos: v3(0, 0, s * 8.5), type: 'hold', team, facingYaw: face },
    { pos: v3(-6, 0, s * 11), type: 'hold', team, facingYaw: face },
    { pos: v3(6, 0, s * 11), type: 'hold', team, facingYaw: face },
    { pos: v3(-6, GANTRY, s * 15.5), type: 'overwatch', team, facingYaw: face },
    { pos: v3(6, GANTRY, s * 15.5), type: 'overwatch', team, facingYaw: face },
    { pos: v3(-20, 0, s * 12), type: 'flank', team },
    { pos: v3(20, 0, s * 12), type: 'flank', team },
  );
}
tacticalPoints.push({ pos: v3(-20, 0, 0), type: 'hold' }, { pos: v3(20, 0, 0), type: 'hold' });

const MOLTEN = 0xff6a1a, BLUE = 0x2fa8ff, ORANGE = 0xff7a1a;
const lights: LightDef[] = [
  { pos: v3(0, 1.5, 0), color: MOLTEN, intensity: 55, distance: 22 },
  { pos: v3(0, 6, -11), color: 0xffd9a8, intensity: 30, distance: 22 },
  { pos: v3(0, 6, 11), color: 0xffd9a8, intensity: 30, distance: 22 },
  { pos: v3(-20, 5, 0), color: BLUE, intensity: 20, distance: 22 },
  { pos: v3(20, 5, 0), color: ORANGE, intensity: 20, distance: 22 },
  { pos: v3(0, 5.5, -27), color: BLUE, intensity: 28, distance: 24 },
  { pos: v3(0, 5.5, 27), color: ORANGE, intensity: 28, distance: 24 },
];

export const FOUNDRY: MapDef = {
  id: 'foundry',
  name: 'FOUNDRY',
  description: 'Compact smelting works around a molten channel. Close quarters, fast rotations.',
  bounds: { minX: -OUT_X, maxX: OUT_X, minZ: -OUT_Z, maxZ: OUT_Z },
  killY: -20,
  solids: b.solids,
  ramps: b.ramps,
  zones,
  spawns: [
    ...[-15, -5, 5, 15, -10, 10].map((x) => ({ team: 0, pos: v3(x, 0, -29), yaw: Math.PI })),
    ...[-15, -5, 5, 15, -10, 10].map((x) => ({ team: 1, pos: v3(x, 0, 29), yaw: 0 })),
  ],
  // the channel is molten along its length; the grates (y=0) and a running jump stay safe
  // overlapping circles cover the whole molten surface (x -9.6..9.6); the grates sit above yMax, so they stay safe
  hazards: [-8.5, -4.25, 0, 4.25, 8.5].map((x) => ({ kind: 'plasma' as const, center: v3(x, -2, 0), radius: x % 1 ? 2.9 : 3.1, yMin: -2.5, yMax: -0.5, dps: 45 })),
  liquids: [{ min: [-9.6, -2], max: [9.6, 2], y: -1.96 }],
  lights,
  ammoStations: [v3(-20, 0, -1), v3(20, 0, 1), v3(-13, 0, -29), v3(13, 0, 29)],
  tacticalPoints,
  theme: { background: 0x0e0704, fog: 0x160a05, fogDensity: 0.012, floor: 0xb0a49a, wall: 0xc8b8a8, neutral: 0xffa14a, hazard: 0xff6a1a, sky: 'ceiling' , style: 'foundry' },
  screens: [{ pos: v3(0, 5.5, -19.9), rotY: 0, team: 0 }, { pos: v3(0, 5.5, 19.9), rotY: Math.PI, team: 1 }],
};
