import { v3 } from '../math';
import { mapBuilder } from './builder';
import type { LightDef, MapDef, TacticalPointDef, ZoneDef } from './types';

/**
 * GROVE PARK - a city park with a playground, a basketball court and a skate bowl.
 *
 *   [ north car park (SPECTRE) .................................... ]
 *   [ trees, hedges, swings, kiosk ....                              ]
 *   [ skate bowl (sunken) ]  [ playground fort + slides ]  [ basketball court ]
 *   [ trees, hedges, swings, kiosk ....                              ]
 *   [ south car park (VANGUARD) ................................... ]
 *
 * The fort's deck (2.4 m) is the high ground: reached by two climbing ramps, left by the slides.
 * The bowl is a low route on the west side; the court is open ground on the east.
 */
const b = mapBuilder();
const { box, boxZ, prop, prop4, propZ, ramp, rampZ } = b;
const OUT_X = 30, OUT_Z = 40, DECK = 2.4, PATH = 0.04, SOFT = 0.08, COURT = 0.06;

// ---------------------------------------------------------------- ground (grass, with the skate bowl cut out)
const BX0 = -27, BX1 = -11, BZ = 8;
box(-OUT_X, -1, -OUT_Z, OUT_X, 0, -BZ, 'floor', 'grass');
box(-OUT_X, -1, BZ, OUT_X, 0, OUT_Z, 'floor', 'grass');
box(-OUT_X, -1, -BZ, BX0, 0, BZ, 'floor', 'grass');
box(BX1, -1, -BZ, OUT_X, 0, BZ, 'floor', 'grass');
// paths, car parks, play surface, court
box(-2.5, 0, -30, 2.5, PATH, -9, 'floor', 'path');
box(-2.5, 0, 9, 2.5, PATH, 30, 'floor', 'path');
boxZ(-OUT_X, 0, 30, OUT_X, PATH, OUT_Z, 'floor', 'lot');
box(-9, 0, -9, 9, SOFT, 9, 'floor', 'rubber');
box(13, 0, -8, 27, COURT, 8, 'floor', 'court');

// ---------------------------------------------------------------- skate bowl (sunken, concrete)
const BD = -1.5, R = 3.5;
box(BX0 + R, -2.5, -BZ + R, BX1 - R, BD, BZ - R, 'floor', 'bowl');
ramp(BX0, BX0 + R, -BZ + R, BZ - R, 'x', 0, BD, 'bowl');
ramp(BX1 - R, BX1, -BZ + R, BZ - R, 'x', BD, 0, 'bowl');
rampZ(BX0 + R, BX1 - R, BZ - R, BZ, 'z', BD, 0, 'bowl');
for (const x of [BX0, BX1 - R]) boxZ(x, -1, BZ - R, x + R, 0, BZ, 'floor', 'deck');

// ---------------------------------------------------------------- perimeter: low park wall (collision is tall)
const WH = 10;
box(-OUT_X - 1, -1, -OUT_Z - 1, OUT_X + 1, WH, -OUT_Z, 'wall', 'parkwall');
box(-OUT_X - 1, -1, OUT_Z, OUT_X + 1, WH, OUT_Z + 1, 'wall', 'parkwall');
box(-OUT_X - 1, -1, -OUT_Z, -OUT_X, WH, OUT_Z, 'wall', 'parkwall');
box(OUT_X, -1, -OUT_Z, OUT_X + 1, WH, OUT_Z, 'wall', 'parkwall');

// ---------------------------------------------------------------- the playground fort (centre)
box(-3, DECK - 0.3, -2, 3, DECK, 2, 'walkway', 'playdeck');
rampZ(-1.2, 1.2, 2, 8, 'z', DECK, SOFT, 'climb');          // climbing ramps up from both team sides
ramp(3, 8.5, -0.6, 0.6, 'x', DECK, SOFT, 'slide');         // slides down to east and west
ramp(-8.5, -3, -0.6, 0.6, 'x', SOFT, DECK, 'slide');
prop4(2.85, 1.85, 0.3, DECK - 0.3, 0.3, 'pillar', 'post', SOFT);
for (const [x0, x1] of [[-3, -1.2], [1.2, 3]]) boxZ(x0, DECK, 1.85, x1, DECK + 0.9, 2, 'rail', 'playrail');
for (const x of [-3, 2.85]) boxZ(x, DECK, 0.6, x + 0.15, DECK + 0.9, 2, 'rail', 'playrail');
// springy riders and a climbing dome on the play surface
prop4(6, 5.5, 0.6, 0.9, 1.0, 'coverLow', 'rider', SOFT);
propZ(-5.5, 5.5, 2.4, 1.2, 2.4, 'coverLow', 'dome', SOFT);

// ---------------------------------------------------------------- basketball court (east)
propZ(20, 7.6, 0.3, 3.8, 0.3, 'pillar', 'hoop', COURT);
propZ(13, 3, 0.6, 0.9, 2.2, 'coverLow', 'bench', COURT);
propZ(27, 3, 0.6, 0.9, 2.2, 'coverLow', 'bench', COURT);
propZ(20, 0, 2.2, 1.1, 0.8, 'coverLow', 'ballrack', COURT);

// ---------------------------------------------------------------- around the park
prop4(13.5, 18, 0.25, 2.6, 0.25, 'pillar', 'swingpost');      // swing sets (posts collide, seats are visual)
prop4(18.5, 18, 0.25, 2.6, 0.25, 'pillar', 'swingpost');
propZ(-20, 22, 5, 3.2, 4, 'cover', 'kiosk');                  // toilet block / kiosk
prop4(8, 14, 5, 1.2, 1.0, 'coverLow', 'hedge');
prop4(24, 13, 1.0, 1.2, 4, 'coverLow', 'hedge');
prop4(11, 25, 4, 1.2, 1.0, 'coverLow', 'hedge');
propZ(-8, 24, 1.0, 1.2, 6, 'coverLow', 'hedge');
prop4(5, 20, 1.8, 0.9, 0.6, 'coverLow', 'bench', PATH);
propZ(-26, 14, 2.2, 1.6, 1.4, 'cover', 'dumpster');
for (const [x, z] of [[6, 10.5], [16, 11], [26, 21], [9, 29], [22, 27], [27, 10]]) prop4(x, z, 0.5, 3, 0.5, 'pillar', 'tree');
for (const [x, z] of [[-14, 13], [-26, 27], [-13, 27], [-27, 18]]) propZ(x, z, 0.5, 3, 0.5, 'pillar', 'tree');
prop4(3.2, 16, 0.3, 5, 0.3, 'pillar', 'lamppost');

// ---------------------------------------------------------------- car parks (bases): low wall with gaps, parked cars
for (const [x0, x1] of [[-30, -18], [-12, -3], [3, 12], [18, 30]]) boxZ(x0, 0, 29.6, x1, 1.1, 30, 'coverLow', 'lowwall');
prop4(14, 34, 2.0, 1.5, 4.4, 'cover', 'car');
prop4(26, 34.5, 2.0, 1.5, 4.4, 'cover', 'van');
propZ(-8, 33.5, 2.0, 1.5, 4.4, 'cover', 'car');
propZ(7, 34, 2.0, 1.5, 4.4, 'cover', 'carWreck');

const zones: ZoneDef[] = [
  { id: 'base_s', name: 'South Car Park', min: [-30, -40], max: [30, -30], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 0 },
  { id: 'base_n', name: 'North Car Park', min: [-30, 30], max: [30, 40], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 1 },
  { id: 'fort', name: 'Playground Fort', min: [-3, -2], max: [3, 2], yMin: 2, yMax: 4, kind: 'high', importance: 0.8 },
  { id: 'playground', name: 'Playground', min: [-9, -9], max: [9, 9], yMin: -1, yMax: 1.5, kind: 'center', importance: 0.65 },
  { id: 'bowl', name: 'Skate Bowl', min: [-27, -8], max: [-11, 8], yMin: -2.5, yMax: 0.5, kind: 'low', importance: 0.5 },
  { id: 'court', name: 'Basketball Court', min: [13, -8], max: [27, 8], yMin: -1, yMax: 2, kind: 'lane', importance: 0.5 },
  { id: 'lawn_s', name: 'South Lawn', min: [-30, -30], max: [30, -9], yMin: -1, yMax: 2, kind: 'lane', importance: 0.4 },
  { id: 'lawn_n', name: 'North Lawn', min: [-30, 9], max: [30, 30], yMin: -1, yMax: 2, kind: 'lane', importance: 0.4 },
];

const tacticalPoints: TacticalPointDef[] = [];
for (const team of [0, 1]) {
  const s = team === 0 ? -1 : 1, face = team === 0 ? Math.PI : 0;
  tacticalPoints.push(
    { pos: v3(0, DECK, s * 1), type: 'overwatch', team, facingYaw: face },
    { pos: v3(-5.5, SOFT, s * 8.2), type: 'hold', team, facingYaw: face },
    { pos: v3(8, 0, s * 12.5), type: 'hold', team, facingYaw: face },
    { pos: v3(20, COURT, s * 3), type: 'hold', team, facingYaw: face },
    { pos: v3(-19, BD, s * 2), type: 'flank', team },
    { pos: v3(24, 0, s * 16), type: 'flank', team },
    { pos: v3(-16, 0, s * 22), type: 'flank', team },
  );
}
tacticalPoints.push({ pos: v3(6, SOFT, -3), type: 'hold' }, { pos: v3(-6, SOFT, 3), type: 'hold' }, { pos: v3(10.5, 0, 0), type: 'hold' });

const lights: LightDef[] = [];

export const GROVE: MapDef = {
  id: 'grove',
  name: 'GROVE PARK',
  description: 'Sunny city park: a playground fort with slides in the middle, a skate bowl to the west and a basketball court to the east.',
  bounds: { minX: -OUT_X, maxX: OUT_X, minZ: -OUT_Z, maxZ: OUT_Z },
  killY: -20,
  solids: b.solids,
  ramps: b.ramps,
  zones,
  spawns: [
    ...[-22, -14, -4, 4, 18, 22].map((x) => ({ team: 0, pos: v3(x, PATH, -38), yaw: Math.PI })),
    ...[-22, -14, -4, 4, 18, 22].map((x) => ({ team: 1, pos: v3(x, PATH, 38), yaw: 0 })),
  ],
  hazards: [],
  lights,
  ammoStations: [v3(-6, PATH, -27), v3(6, PATH, 27), v3(22, COURT, -6), v3(22, COURT, 6)],
  tacticalPoints,
  theme: {
    background: 0x9fbedc, fog: 0xa8c2da, fogDensity: 0.0045, floor: 0xffffff, wall: 0xffffff, neutral: 0xffd34d, hazard: 0xff6a2a,
    sky: 'outdoor', style: 'park',
    outdoor: { skyTop: 0x3b74c0, skyHorizon: 0xc4d8e8, sun: 0xfff1d6, sunIntensity: 2.4, sunDir: [-0.45, 0.8, 0.3], hemiSky: 0xcfe2ff, hemiGround: 0x56663a, hemi: 1.0, ambient: 0.2, clouds: 0.35 },
  },
};
