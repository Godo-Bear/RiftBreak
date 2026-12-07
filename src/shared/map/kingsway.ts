import { v3 } from '../math';
import { mapBuilder } from './builder';
import type { LightDef, MapDef, TacticalPointDef, ZoneDef } from './types';

/**
 * KINGSWAY - a shopping street at dusk, crossed by a highway overpass.
 *
 *   [ north end (SPECTRE) .......................................... ]
 *   [ shops | sidewalk | road (cars) | sidewalk | shops ]   shops are enterable: window, door, back room
 *   [ side street ][== OVERPASS deck (4.5 m), stairs from all four sidewalks ==][ side street ]
 *   [ shops | sidewalk | road        | sidewalk | shops ]
 *   [ south end (VANGUARD) ......................................... ]
 *
 * The overpass is the high ground over the middle; the shops are covered flanks that open
 * onto the side street under the bridge.
 */
const b = mapBuilder();
const { box, box4, prop, prop4, propZ, ramp4 } = b;
const OUT_X = 26, OUT_Z = 46, K = 0.15, DECK = 4.5;

// ---------------------------------------------------------------- ground
box(-OUT_X, -1, -OUT_Z, OUT_X, 0, OUT_Z, 'floor', 'asphalt');
box4(7, 0, 0, 11, K, OUT_Z, 'floor', 'sidewalk');
box4(11.4, 0, 8.4, OUT_X, K, 31.6, 'floor', 'tiles'); // shop floors

// ---------------------------------------------------------------- perimeter: building fronts
const WH = 18;
box(-OUT_X - 1, -1, -OUT_Z - 1, OUT_X + 1, WH, -OUT_Z, 'wall', 'facade');
box(-OUT_X - 1, -1, OUT_Z, OUT_X + 1, WH, OUT_Z + 1, 'wall', 'facade');
box(-OUT_X - 1, -1, -OUT_Z, -OUT_X, WH, OUT_Z, 'wall', 'facade');
box(OUT_X, -1, -OUT_Z, OUT_X + 1, WH, OUT_Z, 'wall', 'facade');

// ---------------------------------------------------------------- shop blocks (x 11..26, z 8..32, mirrored)
const H = 6, LINTEL = 2.8, SILL = 0.9;
// side-street wall (z 8..8.4): door x 16..19
box4(11, 0, 8, 16, H, 8.4, 'wall', 'shopwall');
box4(16, LINTEL, 8, 19, H, 8.4, 'wall', 'shopwall');
box4(19, 0, 8, OUT_X, H, 8.4, 'wall', 'shopwall');
// shopfronts (x 11..11.4): shop A window z 10..15.5 + door 15.5..18.5, shop B window z 22..28
box4(11, 0, 8.4, 11.4, H, 10, 'wall', 'shopfront');
box4(11, 0, 10, 11.4, SILL, 15.5, 'wall', 'sill');
box4(11, LINTEL, 10, 11.4, H, 15.5, 'wall', 'shopfront');
box4(11, LINTEL, 15.5, 11.4, H, 18.5, 'wall', 'shopfront');
box4(11, 0, 18.5, 11.4, H, 22, 'wall', 'shopfront');
box4(11, 0, 22, 11.4, SILL, 28, 'wall', 'sill');
box4(11, LINTEL, 22, 11.4, H, 28, 'wall', 'shopfront');
box4(11, 0, 28, 11.4, H, 32, 'wall', 'shopfront');
// party wall between the shops (z 19.8..20.2): door x 18..21
box4(11.4, 0, 19.8, 18, H, 20.2, 'wall', 'shopwall');
box4(18, LINTEL, 19.8, 21, H, 20.2, 'wall', 'shopwall');
box4(21, 0, 19.8, OUT_X, H, 20.2, 'wall', 'shopwall');
// back wall onto the ends (z 31.6..32): door x 20..23
box4(11.4, 0, 31.6, 20, H, 32, 'wall', 'shopwall');
box4(20, LINTEL, 31.6, 23, H, 32, 'wall', 'shopwall');
box4(23, 0, 31.6, OUT_X, H, 32, 'wall', 'shopwall');
// the floors above the shops (solid: a building, not a playable space)
box4(11, H, 8, OUT_X, 14, 32, 'structure', 'building');
// shop interiors
prop4(22, 12, 0.8, 1.05, 4, 'coverLow', 'counter', K);
prop4(15, 14, 1.2, 1.4, 1.2, 'coverLow', 'shelfLow', K);
prop4(23.5, 26, 0.6, 2.0, 5, 'cover', 'shelf', K);
prop4(16, 25.5, 2.4, 1.0, 1.0, 'coverLow', 'crate', K);

// ---------------------------------------------------------------- the overpass
box(-OUT_X, DECK - 0.6, -4, OUT_X, DECK, 4, 'walkway', 'deck');
prop4(6.4, 0, 1.0, DECK - 0.6, 1.4, 'pillar', 'support');
prop4(18, 0, 1.0, DECK - 0.6, 1.4, 'pillar', 'support');
ramp4(8.2, 10.8, 4, 14, 'z', DECK, K, 'stairs');                 // stairs from all four sidewalks
box4(0, DECK, 3.85, 8.2, DECK + 1.05, 4, 'rail', 'guardrail');
box4(10.8, DECK, 3.85, OUT_X, DECK + 1.05, 4, 'rail', 'guardrail');
prop4(5, 2, 4.4, 1.5, 2.0, 'cover', 'car', DECK);
prop4(16, 0, 4, 1.05, 0.6, 'coverLow', 'jersey', DECK);
prop4(22, 2.4, 2.2, 2.6, 2.6, 'cover', 'van', DECK);

// ---------------------------------------------------------------- street level
prop(0, 0, 2.4, 2.8, 6, 'cover', 'truck');                        // jack-knifed truck under the bridge
prop4(3.5, 20, 2.0, 1.5, 4.4, 'cover', 'car');
prop4(4, 29, 2.0, 1.5, 4.4, 'cover', 'carWreck');
propZ(0, 25, 0.7, 1.05, 3.2, 'coverLow', 'jersey');
prop4(9, 24, 0.6, 1.1, 0.6, 'coverLow', 'mailbox', K);
prop4(8.6, 31.5, 0.3, 6, 0.3, 'pillar', 'lamppost', K);
prop4(8.6, 17, 1.6, 2.4, 0.3, 'cover', 'busstop', K);
// side street under the bridge
prop4(22, 4, 4.4, 1.5, 2.0, 'cover', 'carWreck');

// ---------------------------------------------------------------- the ends (bases)
propZ(0, 36, 5, 1.05, 0.7, 'coverLow', 'jersey');
prop4(5, 40, 4.4, 1.5, 2.0, 'cover', 'taxi');
prop4(16, 38, 3, 1.0, 1.0, 'coverLow', 'sandbag');
prop4(22, 40, 2.2, 1.6, 1.4, 'cover', 'dumpster');

const zones: ZoneDef[] = [
  { id: 'base_s', name: 'South End', min: [-26, -46], max: [26, -34], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 0 },
  { id: 'base_n', name: 'North End', min: [-26, 34], max: [26, 46], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 1 },
  { id: 'main_s', name: 'South Kingsway', min: [-11, -34], max: [11, -8], yMin: -1, yMax: 3, kind: 'lane', importance: 0.5 },
  { id: 'main_n', name: 'North Kingsway', min: [-11, 8], max: [11, 34], yMin: -1, yMax: 3, kind: 'lane', importance: 0.5 },
  { id: 'underpass', name: 'Underpass', min: [-11, -8], max: [11, 8], yMin: -1, yMax: 3, kind: 'center', importance: 0.6 },
  { id: 'side_w', name: 'West Side Street', min: [-26, -8], max: [-11, 8], yMin: -1, yMax: 3, kind: 'lane', importance: 0.4 },
  { id: 'side_e', name: 'East Side Street', min: [11, -8], max: [26, 8], yMin: -1, yMax: 3, kind: 'lane', importance: 0.4 },
  { id: 'overpass', name: 'Overpass', min: [-26, -4], max: [26, 4], yMin: 4, yMax: 7, kind: 'high', importance: 0.8 },
  ...([[-1, -1, 'sw'], [1, -1, 'se'], [-1, 1, 'nw'], [1, 1, 'ne']] as const).map(([sx, sz, n]): ZoneDef => (
    { id: `shops_${n}`, name: `${n.toUpperCase()} Shops`, min: [sx < 0 ? -26 : 11.4, sz < 0 ? -31.6 : 8.4], max: [sx < 0 ? -11.4 : 26, sz < 0 ? -8.4 : 31.6], yMin: -1, yMax: 3, kind: 'lane', importance: 0.5 })),
];

const tacticalPoints: TacticalPointDef[] = [];
for (const team of [0, 1]) {
  const s = team === 0 ? -1 : 1, face = team === 0 ? Math.PI : 0;
  tacticalPoints.push(
    { pos: v3(0, 0, s * 10), type: 'hold', team, facingYaw: face },
    { pos: v3(-5, 0, s * 6), type: 'hold', team, facingYaw: face },
    { pos: v3(5, 0, s * 6), type: 'hold', team, facingYaw: face },
    { pos: v3(-14, DECK, s * 2), type: 'overwatch', team, facingYaw: face },
    { pos: v3(14, DECK, s * 2), type: 'overwatch', team, facingYaw: face },
    { pos: v3(-18, K, s * 24), type: 'flank', team },
    { pos: v3(18, K, s * 24), type: 'flank', team },
  );
}
tacticalPoints.push({ pos: v3(-21, 0, 0), type: 'hold' }, { pos: v3(21, 0, 0), type: 'hold' });

const LAMP = 0xffc47a;
const lights: LightDef[] = [
  ...[[-8.6, -31.5], [8.6, -31.5], [-8.6, 31.5], [8.6, 31.5]].map(([x, z]) => ({ pos: v3(x * 0.85, 5.6, z), color: LAMP, intensity: 22, distance: 18 })),
  { pos: v3(0, 3.2, 0), color: LAMP, intensity: 14, distance: 14 },
];

export const KINGSWAY: MapDef = {
  id: 'kingsway',
  name: 'KINGSWAY',
  description: 'Shopping street at dusk under a highway overpass. Fight through the shops or take the bridge.',
  bounds: { minX: -OUT_X, maxX: OUT_X, minZ: -OUT_Z, maxZ: OUT_Z },
  killY: -20,
  solids: b.solids,
  ramps: b.ramps,
  zones,
  spawns: [
    ...[-18, -10, -3, 3, 10, 18].map((x) => ({ team: 0, pos: v3(x, 0, -43), yaw: Math.PI })),
    ...[-18, -10, -3, 3, 10, 18].map((x) => ({ team: 1, pos: v3(x, 0, 43), yaw: 0 })),
  ],
  hazards: [],
  lights,
  ammoStations: [v3(-9, K, -28), v3(9, K, 28), v3(-14, 0, -41), v3(14, 0, 41)],
  tacticalPoints,
  theme: {
    background: 0xc89a7c, fog: 0xa88470, fogDensity: 0.010, floor: 0xffffff, wall: 0xffffff, neutral: 0xffc47a, hazard: 0xff6a2a,
    sky: 'outdoor', style: 'street',
    outdoor: { skyTop: 0x2c3c68, skyHorizon: 0xf2a66c, sun: 0xffb478, sunIntensity: 2.0, sunDir: [-0.75, 0.3, -0.45], hemiSky: 0xa4b6d8, hemiGround: 0x4a3a30, hemi: 0.85, ambient: 0.25, clouds: 0.45, lampsOn: true },
  },
};
