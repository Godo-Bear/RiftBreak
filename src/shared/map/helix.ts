import { v3 } from '../math';
import { mapBuilder } from './builder';
import type { LightDef, MapDef, TacticalPointDef, ZoneDef } from './types';

/**
 * HELIX ARRAY - orbital antenna platform. Floating decks with open space between them: no outer walls,
 * and falling off is fatal (gravity wells and Low-G matter a lot here).
 *
 *   [ north deck (SPECTRE) ................................ ]
 *         |bridge|          ||spine||          |bridge|
 *   [W platform]==ramp==[ antenna core (y=2) ]==ramp==[E platform]   sniper decks (y=4) on each platform
 *         |bridge|          ||spine||          |bridge|
 *   [ south deck (VANGUARD) ............................... ]
 */
const b = mapBuilder();
const { box, box4, prop, prop4, ramp4 } = b;
const CORE = 2, DECK = 4;

// ---------------------------------------------------------------- team decks
for (const sz of [-1, 1]) box(-28, -1, sz * 30, 28, 0, sz * 44, 'floor');
// rails around the decks, with openings where the bridges and the spine meet them
for (const sz of [-1, 1]) {
  box(-28, 0, sz * 43.85, 28, 1.05, sz * 44, 'rail');
  for (const sx of [-1, 1]) box(sx * 27.85, 0, sz * 30, sx * 28, 1.05, sz * 44, 'rail');
}
box4(2, 0, 29.85, 22, 1.05, 30, 'rail');
box4(26, 0, 29.85, 28, 1.05, 30, 'rail');

// ---------------------------------------------------------------- side platforms with sniper decks
for (const sx of [-1, 1]) box(sx * 18, -1, -16, sx * 30, 0, 16, 'floor');
box4(22, -0.4, 16, 26, 0, 30, 'walkway', 'bridge'); // bridges from the team decks
box4(21.85, 0, 16, 22, 1.05, 30, 'rail');
box4(26, 0, 16, 26.15, 1.05, 30, 'rail');
for (const sx of [-1, 1]) box(sx * 24, DECK - 0.4, -4, sx * 30, DECK, 4, 'walkway');
ramp4(25, 29, 4, 14, 'z', DECK, 0); // 0.4 rise per metre: steeper than the step limit is not walkable
prop4(24.5, 3.5, 0.8, DECK - 0.4, 0.8, 'pillar', 'support');
box4(29.85, 0, 0, 30, 1.05, 16, 'rail');
box4(18, 0, 3.15, 18.15, 1.05, 16, 'rail');

// ---------------------------------------------------------------- antenna core platform + spine
box(-10, CORE - 1, -10, 10, CORE, 10, 'floor');
ramp4(10, 18, 0, 3, 'x', CORE, 0); // side platform <-> core
ramp4(0, 2, 10, 30, 'z', CORE, 0); // the spine: long exposed ramp from each team deck to the core
box4(3, CORE, 9.85, 10, CORE + 1.05, 10, 'rail');
box4(9.85, CORE, 4, 10, CORE + 1.05, 10, 'rail');
box(-1.5, CORE, -1.5, 1.5, CORE + 8, 1.5, 'reactor');

// ---------------------------------------------------------------- cover
prop4(5.5, 5.5, 2, 2.2, 2, 'cover', 'crate', CORE);
prop4(6.5, 0, 1, 1.15, 2.6, 'coverLow', 'barrier', CORE);
prop4(22, 6, 1, 1.15, 2, 'coverLow', 'barrier');
prop4(21, 1.5, 1.6, 2.2, 1.6, 'cover', 'crate');
prop4(27, 20, 1, 1.15, 2.4, 'coverLow', 'barrier', 0);
for (const sz of [-1, 1]) {
  prop(-10, sz * 35, 3, 2.2, 1.5, 'cover', 'crate');
  prop(10, sz * 35, 3, 2.2, 1.5, 'cover', 'crate');
  prop(0, sz * 34, 5, 1.2, 1, 'coverLow', 'barrier');
  prop(-20, sz * 37, 2, 2.4, 2, 'cover', 'rack');
  prop(20, sz * 37, 2, 2.4, 2, 'cover', 'rack');
}

const zones: ZoneDef[] = [
  { id: 'base_s', name: 'Vanguard Deck', min: [-28, -44], max: [28, -30], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 0 },
  { id: 'base_n', name: 'Spectre Deck', min: [-28, 30], max: [28, 44], yMin: -1, yMax: 3, kind: 'base', importance: 0.15, team: 1 },
  { id: 'core', name: 'Antenna Core', min: [-10, -10], max: [10, 10], yMin: 1, yMax: 4.5, kind: 'center', importance: 0.85 },
  { id: 'spine_s', name: 'South Spine', min: [-2, -30], max: [2, -10], yMin: -1, yMax: 4, kind: 'lane', importance: 0.4 },
  { id: 'spine_n', name: 'North Spine', min: [-2, 10], max: [2, 30], yMin: -1, yMax: 4, kind: 'lane', importance: 0.4 },
  { id: 'plat_w', name: 'West Platform', min: [-30, -30], max: [-18, 30], yMin: -1, yMax: 2.5, kind: 'lane', importance: 0.5 },
  { id: 'plat_e', name: 'East Platform', min: [18, -30], max: [30, 30], yMin: -1, yMax: 2.5, kind: 'lane', importance: 0.5 },
  { id: 'deck_w', name: 'West Sniper Deck', min: [-30, -4], max: [-24, 4], yMin: 2.5, yMax: 6, kind: 'high', importance: 0.7 },
  { id: 'deck_e', name: 'East Sniper Deck', min: [24, -4], max: [30, 4], yMin: 2.5, yMax: 6, kind: 'high', importance: 0.7 },
];

const tacticalPoints: TacticalPointDef[] = [];
for (const team of [0, 1]) {
  const s = team === 0 ? -1 : 1, face = team === 0 ? Math.PI : 0;
  tacticalPoints.push(
    { pos: v3(-5.5, CORE, s * 7.5), type: 'hold', team, facingYaw: face },
    { pos: v3(5.5, CORE, s * 7.5), type: 'hold', team, facingYaw: face },
    { pos: v3(0, 0, s * 32), type: 'hold', team, facingYaw: face },
    { pos: v3(-27, DECK, s * 2), type: 'overwatch', team, facingYaw: face },
    { pos: v3(27, DECK, s * 2), type: 'overwatch', team, facingYaw: face },
    { pos: v3(-24, 0, s * 20), type: 'flank', team },
    { pos: v3(24, 0, s * 20), type: 'flank', team },
  );
}
tacticalPoints.push({ pos: v3(-4, CORE, 0), type: 'hold' }, { pos: v3(4, CORE, 0), type: 'hold' });

const VIOLET = 0xb48bff, GOLD = 0xffd34d, BLUE = 0x2fa8ff, ORANGE = 0xff7a1a;
const lights: LightDef[] = [
  { pos: v3(0, 8, 0), color: VIOLET, intensity: 70, distance: 30 },
  { pos: v3(-24, 6, 0), color: GOLD, intensity: 28, distance: 24 },
  { pos: v3(24, 6, 0), color: GOLD, intensity: 28, distance: 24 },
  { pos: v3(0, 6, -36), color: BLUE, intensity: 38, distance: 32 },
  { pos: v3(0, 6, 36), color: ORANGE, intensity: 38, distance: 32 },
  { pos: v3(0, 5, -20), color: BLUE, intensity: 18, distance: 18 },
  { pos: v3(0, 5, 20), color: ORANGE, intensity: 18, distance: 18 },
];

export const HELIX_ARRAY: MapDef = {
  id: 'helix',
  name: 'HELIX ARRAY',
  description: 'Orbital antenna platform. Open decks over empty space - falling off is fatal.',
  bounds: { minX: -34, maxX: 34, minZ: -46, maxZ: 46 },
  killY: -25,
  solids: b.solids,
  ramps: b.ramps,
  zones,
  spawns: [
    ...[-20, -8, 8, 20, -14, 14].map((x) => ({ team: 0, pos: v3(x, 0, -40), yaw: Math.PI })),
    ...[-20, -8, 8, 20, -14, 14].map((x) => ({ team: 1, pos: v3(x, 0, 40), yaw: 0 })),
  ],
  hazards: [],
  lights,
  ammoStations: [v3(-21, 0, -10), v3(21, 0, 10), v3(-23, 0, -40), v3(23, 0, 40)],
  tacticalPoints,
  reactor: { pos: v3(0, CORE, 0), radius: 1.5, height: 8, style: 'antenna' },
  theme: { background: 0x020309, fog: 0x05060f, fogDensity: 0.006, floor: 0xa8acc0, wall: 0xb8bccc, neutral: 0xb48bff, hazard: 0xb48bff, sky: 'space' , style: 'orbital' },
};
