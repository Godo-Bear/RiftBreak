import { v3 } from '../math';
import { mapBuilder } from './builder';
import type { LightDef, MapDef, TacticalPointDef, ZoneDef } from './types';

/**
 * CRYO-7 - frozen specimen vault.
 *
 *   [ north base (SPECTRE) ........................ ]
 *   [W lane]|  cryo-tank hall (north)               |[E lane]
 *   [W mezz]|  ==== coolant trench (y=-2.5) ====    |[E mezz]   two floor-level bridges cross the trench
 *   [W lane]|  cryo-tank hall (south)               |[E lane]
 *   [ south base (VANGUARD) ....................... ]
 *
 * The trench's centre is flooded with lethal coolant. Mezzanines (y=3.5) overlook both halves.
 */
const b = mapBuilder();
const { box, box4, prop, prop4, ramp4 } = b;
const OUT_X = 30, OUT_Z = 42, MEZZ = 3.5;

// ---------------------------------------------------------------- floors + coolant trench
box(-OUT_X, -6, 3, OUT_X, 0, OUT_Z, 'floor');
box(-OUT_X, -6, -OUT_Z, OUT_X, 0, -3, 'floor');
box4(18, -6, 0, OUT_X, 0, 3, 'floor');
box(-18, -6, -3, 18, -2.5, 3, 'floor', 'pit');
ramp4(12, 18, -3, 3, 'x', -2.5, 0); // trench ends slope up to the lanes
// two bridges across the trench (floor level, the trench passes underneath)
for (const x of [-8, 8]) box(x - 2, -0.4, -3, x + 2, 0, 3, 'walkway', 'bridge');
for (const x of [-8, 8]) for (const rx of [x - 2.15, x + 2]) box(rx, 0, -3, rx + 0.15, 1.05, 3, 'rail'); // rails along the bridge sides

// ---------------------------------------------------------------- perimeter
const WH = 10;
box(-OUT_X - 1, -6, -OUT_Z - 1, OUT_X + 1, WH, -OUT_Z, 'wall', 'outer');
box(-OUT_X - 1, -6, OUT_Z, OUT_X + 1, WH, OUT_Z + 1, 'wall', 'outer');
box(-OUT_X - 1, -6, -OUT_Z, -OUT_X, WH, OUT_Z, 'wall', 'outer');
box(OUT_X, -6, -OUT_Z, OUT_X + 1, WH, OUT_Z, 'wall', 'outer');

// ---------------------------------------------------------------- base separators (three doors each)
for (const sz of [-1, 1]) {
  const z0 = sz * 26, z1 = sz * 28;
  const doors: [number, number][] = [[-15, -11], [-3, 3], [11, 15]];
  let x = -OUT_X;
  for (const [d0, d1] of doors) {
    box(x, 0, z0, d0, 8, z1, 'wall', 'separator');
    box(d0, 3.6, z0, d1, 8, z1, 'wall', 'lintel');
    x = d1;
  }
  box(x, 0, z0, OUT_X, 8, z1, 'wall', 'separator');
}

// ---------------------------------------------------------------- mezzanines over the side lanes
for (const sx of [-1, 1]) box(sx * 22, MEZZ - 0.4, -14, sx * 28, MEZZ, 14, 'walkway');
ramp4(23, 27, 14, 22, 'z', MEZZ, 0);
prop4(25, 7, 1, MEZZ - 0.4, 1, 'pillar', 'support');
prop4(25, 0, 1, MEZZ - 0.4, 1, 'pillar', 'support');
prop4(22.2, 4, 0.5, 1.1, 5, 'coverLow', 'barrier', MEZZ); // cover facing the hall

// ---------------------------------------------------------------- cryo tanks and cover
prop4(6, 12, 1.8, 3.2, 1.8, 'cover', 'tank');
prop4(13, 8, 1.8, 3.2, 1.8, 'cover', 'tank');
prop4(5, 20, 1.8, 3.2, 1.8, 'cover', 'tank');
prop(0, 15, 3, 1.15, 1, 'coverLow', 'barrier'); prop(0, -15, 3, 1.15, 1, 'coverLow', 'barrier');
prop4(14, 17, 4, 1.15, 1, 'coverLow', 'barrier');
prop4(19.5, 8, 1, 1.15, 3, 'coverLow', 'barrier');
prop4(5.5, 1.8, 1.1, 1.2, 1.1, 'coverLow', 'crate', -2.5); // trench crates beside the coolant
// lanes under the mezzanines
prop4(28, 24, 2, 2.2, 2, 'cover', 'crate');
// bases
for (const sz of [-1, 1]) {
  prop(-8, sz * 34, 3, 2.2, 1.5, 'cover', 'crate');
  prop(8, sz * 34, 3, 2.2, 1.5, 'cover', 'crate');
  prop(0, sz * 31, 5, 1.2, 1, 'coverLow', 'barrier');
  prop(-21, sz * 33, 2, 2.4, 2, 'cover', 'rack');
  prop(21, sz * 33, 2, 2.4, 2, 'cover', 'rack');
}

const zones: ZoneDef[] = [
  { id: 'base_s', name: 'Vanguard Airlock', min: [-30, -42], max: [30, -28], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 0 },
  { id: 'base_n', name: 'Spectre Airlock', min: [-30, 28], max: [30, 42], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 1 },
  { id: 'hall_s', name: 'South Tank Hall', min: [-22, -26], max: [22, -3], yMin: -1, yMax: 3, kind: 'center', importance: 0.55 },
  { id: 'hall_n', name: 'North Tank Hall', min: [-22, 3], max: [22, 26], yMin: -1, yMax: 3, kind: 'center', importance: 0.55 },
  { id: 'trench', name: 'Coolant Trench', min: [-18, -3], max: [18, 3], yMin: -3.5, yMax: -1, kind: 'low', importance: 0.5 },
  { id: 'lane_w', name: 'West Lane', min: [-30, -26], max: [-22, 26], yMin: -1, yMax: 3, kind: 'lane', importance: 0.45 },
  { id: 'lane_e', name: 'East Lane', min: [22, -26], max: [30, 26], yMin: -1, yMax: 3, kind: 'lane', importance: 0.45 },
  { id: 'mezz_w', name: 'West Mezzanine', min: [-28, -14], max: [-22, 14], yMin: 2.5, yMax: 5.5, kind: 'high', importance: 0.75 },
  { id: 'mezz_e', name: 'East Mezzanine', min: [22, -14], max: [28, 14], yMin: 2.5, yMax: 5.5, kind: 'high', importance: 0.75 },
];

const tacticalPoints: TacticalPointDef[] = [];
for (const team of [0, 1]) {
  const s = team === 0 ? -1 : 1, face = team === 0 ? Math.PI : 0;
  tacticalPoints.push(
    { pos: v3(0, 0, s * 16.5), type: 'hold', team, facingYaw: face },
    { pos: v3(-9, 0, s * 12), type: 'hold', team, facingYaw: face },
    { pos: v3(9, 0, s * 12), type: 'hold', team, facingYaw: face },
    { pos: v3(-25, MEZZ, s * 10), type: 'overwatch', team, facingYaw: face },
    { pos: v3(25, MEZZ, s * 10), type: 'overwatch', team, facingYaw: face },
    { pos: v3(-26, 0, s * 4), type: 'flank', team },
    { pos: v3(26, 0, s * 4), type: 'flank', team },
  );
}
tacticalPoints.push({ pos: v3(-8, 0, 0), type: 'hold' }, { pos: v3(8, 0, 0), type: 'hold' });

const ICE = 0x9fe8ff, BLUE = 0x2fa8ff, ORANGE = 0xff7a1a;
const lights: LightDef[] = [
  { pos: v3(0, 2, 0), color: 0x5fd8ff, intensity: 45, distance: 22 }, // coolant glow
  { pos: v3(0, 7, -15), color: ICE, intensity: 40, distance: 30 },
  { pos: v3(0, 7, 15), color: ICE, intensity: 40, distance: 30 },
  { pos: v3(-25, 6.5, 0), color: BLUE, intensity: 22, distance: 24 },
  { pos: v3(25, 6.5, 0), color: ORANGE, intensity: 22, distance: 24 },
  { pos: v3(0, 6, -35), color: BLUE, intensity: 32, distance: 30 },
  { pos: v3(0, 6, 35), color: ORANGE, intensity: 32, distance: 30 },
];

export const CRYO_7: MapDef = {
  id: 'cryo7',
  name: 'CRYO-7',
  description: 'Frozen specimen vault split by a flooded coolant trench. Mid-range lanes, mezzanine overwatch.',
  bounds: { minX: -OUT_X, maxX: OUT_X, minZ: -OUT_Z, maxZ: OUT_Z },
  killY: -20,
  solids: b.solids,
  ramps: b.ramps,
  zones,
  spawns: [
    ...[-18, -6, 6, 18, -24, 24].map((x) => ({ team: 0, pos: v3(x, 0, -38), yaw: Math.PI })),
    ...[-18, -6, 6, 18, -24, 24].map((x) => ({ team: 1, pos: v3(x, 0, 38), yaw: 0 })),
  ],
  hazards: [{ kind: 'plasma', center: v3(0, -2.5, 0), radius: 3.6, yMin: -3, yMax: -1, dps: 30 }],
  lights,
  ammoStations: [v3(-20, 0, -5), v3(20, 0, 5), v3(-14, 0, -36), v3(14, 0, 36)],
  tacticalPoints,
  theme: { background: 0x060d16, fog: 0x0a1622, fogDensity: 0.011, floor: 0xc8dce8, wall: 0xd8e6ee, neutral: 0x9fe8ff, hazard: 0x5fd8ff, sky: 'ceiling' , style: 'cryo' },
  screens: [{ pos: v3(0, 6, -25.9), rotY: 0, team: 0 }, { pos: v3(0, 6, 25.9), rotY: Math.PI, team: 1 }],
};
