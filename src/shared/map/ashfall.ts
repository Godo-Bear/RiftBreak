import { v3 } from '../math';
import { mapBuilder } from './builder';
import type { LightDef, MapDef, TacticalPointDef, ZoneDef } from './types';

/**
 * ASHFALL JUNCTION - an abandoned downtown crossroads.
 *
 *   [ north end: barricaded avenue (SPECTRE) ................... ]
 *   [ back alley ]  |  avenue  |  [ back alley ]
 *   [ ruined block ]|  (cars)  |[ ruined block ]   each block: ground floor + open upper floor (stairs inside)
 *   [ cross street ====== junction (wrecked bus) ====== cross street ]
 *   [ ruined block ]|          |[ ruined block ]
 *   [ south end: barricaded avenue (VANGUARD) ................. ]
 *
 * The avenue is the fast, open route; the ruined buildings are the slower, covered flanks with
 * upper-floor overwatch onto the cross street. Sidewalks are a kerb (0.15 m) above the road.
 */
const b = mapBuilder();
const { box, box4, prop, prop4, propZ, ramp4 } = b;
const OUT_X = 32, OUT_Z = 44, UP = 3.5, K = 0.15;

// ---------------------------------------------------------------- ground
box(-OUT_X, -1, -OUT_Z, OUT_X, 0, OUT_Z, 'floor', 'asphalt');
box4(8, 0, 12, 12, K, OUT_Z, 'floor', 'sidewalk');      // avenue sidewalks
box4(8, 0, 6, OUT_X, K, 12, 'floor', 'sidewalk');       // cross-street sidewalks (incl. corners)
box4(12.5, 0, 12.5, OUT_X, K, 27.5, 'floor', 'interior'); // building ground floors

// ---------------------------------------------------------------- perimeter: building fronts all round
const WH = 16;
box(-OUT_X - 1, -1, -OUT_Z - 1, OUT_X + 1, WH, -OUT_Z, 'wall', 'facade');
box(-OUT_X - 1, -1, OUT_Z, OUT_X + 1, WH, OUT_Z + 1, 'wall', 'facade');
box(-OUT_X - 1, -1, -OUT_Z, -OUT_X, WH, OUT_Z, 'wall', 'facade');
box(OUT_X, -1, -OUT_Z, OUT_X + 1, WH, OUT_Z, 'wall', 'facade');

// ---------------------------------------------------------------- four ruined buildings (x 12..32, z 12..28, mirrored)
const H = 7.5, LINTEL = 2.9;
// south wall, facing the cross street: door at x 17..20, upper-floor parapet over x 22..32
box4(12, 0, 12, 17, H, 12.5, 'wall', 'ruin');
box4(17, LINTEL, 12, 20, H, 12.5, 'wall', 'ruin');
box4(20, 0, 12, 22, H, 12.5, 'wall', 'ruin');
box4(22, 0, 12, OUT_X, UP + 1.2, 12.5, 'wall', 'ruin');
// west wall, facing the avenue: door z 16..19, a broken window z 22..25 you can vault through
box4(12, 0, 12.5, 12.5, H, 16, 'wall', 'ruin');
box4(12, LINTEL, 16, 12.5, H, 19, 'wall', 'ruin');
box4(12, 0, 19, 12.5, H, 22, 'wall', 'ruin');
box4(12, 0, 22, 12.5, 1.0, 25, 'wall', 'sill');
box4(12, LINTEL, 22, 12.5, H, 25, 'wall', 'ruin');
box4(12, 0, 25, 12.5, H, 28, 'wall', 'ruin');
// north wall, onto the back alley: door x 24..27 (under the upper floor)
box4(12.5, 0, 27.5, 24, H, 28, 'wall', 'ruin');
box4(24, LINTEL, 27.5, 27, H, 28, 'wall', 'ruin');
box4(27, 0, 27.5, OUT_X, H, 28, 'wall', 'ruin');
// upper floor (open to the sky) over the east half, stairs along the north wall, rail on the open edge
box4(22, UP - 0.4, 12.5, OUT_X, UP, 27.5, 'walkway', 'slab');
ramp4(14, 22, 23.5, 27.5, 'x', K, UP, 'stairs');
box4(21.85, UP, 12.5, 22, UP + 1.05, 23.5, 'rail', 'railing');
// interior cover
prop4(14.5, 20, 1.4, 1.0, 1.4, 'coverLow', 'crate', K);
prop4(27, 18, 3, 1.05, 0.8, 'coverLow', 'counter', K);
prop4(28, 23, 1.2, 1.0, 2.2, 'coverLow', 'crate', UP);
prop4(25, 16, 2.4, 1.0, 0.8, 'coverLow', 'rubble', UP);

// ---------------------------------------------------------------- the junction and the avenue
prop(0, 0, 10, 3.1, 2.6, 'cover', 'bus');                     // wrecked city bus across the crossroads
prop4(4.5, 9, 2.0, 1.5, 4.4, 'cover', 'car');
prop4(5, 19, 2.0, 1.5, 4.4, 'cover', 'carWreck');
propZ(0, 15, 0.7, 1.05, 3.2, 'coverLow', 'jersey');
prop4(3, 25, 3.2, 1.05, 0.7, 'coverLow', 'jersey');
prop4(7, 28, 0.7, 1.0, 0.7, 'coverLow', 'firebarrel');
// cross street
prop4(19, 3, 4.4, 1.5, 2.0, 'cover', 'car');
prop4(29.5, 0, 3, 2.2, 7, 'cover', 'rubble');                // collapsed facade at the street ends
// street furniture
prop4(11, 10, 0.3, 6, 0.3, 'pillar', 'lamppost');
prop4(11, 31, 0.3, 6, 0.3, 'pillar', 'lamppost');
prop4(10, 22, 1.4, 0.7, 1.4, 'coverLow', 'planter', K);
// back alleys
prop4(20, 31, 2.2, 1.6, 1.4, 'cover', 'dumpster');
prop4(29, 30.5, 1.4, 1.0, 1.4, 'coverLow', 'crate');

// ---------------------------------------------------------------- the barricaded ends (bases)
propZ(0, 34, 6, 1.1, 0.8, 'coverLow', 'jersey');
prop4(4, 36.5, 4.4, 1.5, 2.0, 'cover', 'carWreck');
prop4(18, 35.5, 3, 1.0, 1.0, 'coverLow', 'sandbag');
prop4(27, 36.5, 6, 2.6, 2.4, 'cover', 'container');

const zones: ZoneDef[] = [
  { id: 'base_s', name: 'South Barricade', min: [-32, -44], max: [32, -34], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 0 },
  { id: 'base_n', name: 'North Barricade', min: [-32, 34], max: [32, 44], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 1 },
  { id: 'ave_s', name: 'South Avenue', min: [-12, -34], max: [12, -12], yMin: -1, yMax: 3, kind: 'lane', importance: 0.5 },
  { id: 'ave_n', name: 'North Avenue', min: [-12, 12], max: [12, 34], yMin: -1, yMax: 3, kind: 'lane', importance: 0.5 },
  { id: 'junction', name: 'The Junction', min: [-12, -12], max: [12, 12], yMin: -1, yMax: 3, kind: 'center', importance: 0.75 },
  { id: 'cross_w', name: 'West Cross Street', min: [-32, -12], max: [-12, 12], yMin: -1, yMax: 3, kind: 'lane', importance: 0.45 },
  { id: 'cross_e', name: 'East Cross Street', min: [12, -12], max: [32, 12], yMin: -1, yMax: 3, kind: 'lane', importance: 0.45 },
  ...([[-1, -1, 'sw'], [1, -1, 'se'], [-1, 1, 'nw'], [1, 1, 'ne']] as const).flatMap(([sx, sz, n]): ZoneDef[] => [
    { id: `bldg_${n}`, name: `${n.toUpperCase()} Ruin`, min: [sx < 0 ? -32 : 12.5, sz < 0 ? -27.5 : 12.5], max: [sx < 0 ? -12.5 : 32, sz < 0 ? -12.5 : 27.5], yMin: -1, yMax: 2.5, kind: 'lane', importance: 0.5 },
    { id: `upper_${n}`, name: `${n.toUpperCase()} Upper Floor`, min: [sx < 0 ? -32 : 22, sz < 0 ? -27.5 : 12.5], max: [sx < 0 ? -22 : 32, sz < 0 ? -12.5 : 27.5], yMin: 2.8, yMax: 5, kind: 'high', importance: 0.75 },
  ]),
];

const tacticalPoints: TacticalPointDef[] = [];
for (const team of [0, 1]) {
  const s = team === 0 ? -1 : 1, face = team === 0 ? Math.PI : 0;
  tacticalPoints.push(
    { pos: v3(0, 0, s * 4.5), type: 'hold', team, facingYaw: face },
    { pos: v3(-7, 0, s * 13), type: 'hold', team, facingYaw: face },
    { pos: v3(7, 0, s * 13), type: 'hold', team, facingYaw: face },
    { pos: v3(-27, UP, s * 14), type: 'overwatch', team, facingYaw: face },
    { pos: v3(27, UP, s * 14), type: 'overwatch', team, facingYaw: face },
    { pos: v3(-24, 0, s * 31), type: 'flank', team },
    { pos: v3(24, 0, s * 31), type: 'flank', team },
    { pos: v3(-16, K, s * 18), type: 'flank', team },
    { pos: v3(16, K, s * 18), type: 'flank', team },
  );
}
tacticalPoints.push({ pos: v3(-20, 0, 0), type: 'hold' }, { pos: v3(20, 0, 0), type: 'hold' });

const FIRE = 0xff8a3a;
const lights: LightDef[] = [
  ...[[-7, -28], [7, -28], [-7, 28], [7, 28]].map(([x, z]) => ({ pos: v3(x, 1.6, z), color: FIRE, intensity: 16, distance: 12 })),
];

export const ASHFALL: MapDef = {
  id: 'ashfall',
  name: 'ASHFALL JUNCTION',
  description: 'Abandoned downtown crossroads: a wrecked bus at the junction, ruined buildings with upper floors on every corner.',
  bounds: { minX: -OUT_X, maxX: OUT_X, minZ: -OUT_Z, maxZ: OUT_Z },
  killY: -20,
  solids: b.solids,
  ramps: b.ramps,
  zones,
  spawns: [
    ...[-18, -6, 6, 18, -24, 24].map((x) => ({ team: 0, pos: v3(x, 0, -41), yaw: Math.PI })),
    ...[-18, -6, 6, 18, -24, 24].map((x) => ({ team: 1, pos: v3(x, 0, 41), yaw: 0 })),
  ],
  hazards: [],
  lights,
  ammoStations: [v3(-10, K, -26), v3(10, K, 26), v3(-16, 0, -38), v3(16, 0, 38)],
  tacticalPoints,
  theme: {
    background: 0x8c949a, fog: 0x8a9196, fogDensity: 0.011, floor: 0xffffff, wall: 0xffffff, neutral: 0xffc070, hazard: 0xff6a2a,
    sky: 'outdoor', style: 'city',
    outdoor: { skyTop: 0x56636f, skyHorizon: 0xb9b3a7, sun: 0xffdcb0, sunIntensity: 1.7, sunDir: [0.55, 0.6, 0.3], hemiSky: 0xc4ccd4, hemiGround: 0x4a4038, hemi: 0.95, ambient: 0.25, clouds: 0.8 },
  },
};
