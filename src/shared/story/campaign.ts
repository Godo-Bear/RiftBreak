import type { MapId } from '../map';
import type { EAbility, GearId, Loadout, QAbility, WeaponId } from '../loadout';
import type { ModeId } from '../modes';
import type { Difficulty, Personality } from '../sim/types';

/**
 * RIFTBREAK campaign: "Signal from NEXUS-09".
 * 5 chapters x 5 missions, played offline against bots on NEXUS-09. Each mission is a normal
 * match configuration (squads, enemy loadouts, mode) plus an objective checked by MissionRunner.
 * Guns, powers and gear used in the campaign unlock as you progress; multiplayer has everything.
 */
export type UnlockId = WeaponId | QAbility | EAbility | GearId | 'armor:warden' | 'skin:relic';

export type Objective =
  | { kind: 'kills'; count: number; src?: string[]; target?: string; label?: string }
  | { kind: 'survive'; seconds: number }
  | { kind: 'hold'; zone: string; seconds: number }
  | { kind: 'teamScore'; count: number }
  | { kind: 'arsenal' };

export interface SquadMember { name?: string; diff: Difficulty; pers?: Personality; loadout?: Partial<Loadout> }

export interface MissionDef {
  id: string;
  chapter: number;
  index: number;
  title: string;
  location: string;
  /** Radio briefing, one line per speaker turn. */
  briefing: string[];
  debrief: string;
  mode?: ModeId;
  /** Arena the mission is fought in (default NEXUS-09). */
  map?: MapId;
  allies: SquadMember[];
  enemies: SquadMember[];
  objective: Objective;
  /** Lives: the mission fails on this many deaths (undefined = unlimited respawns). */
  lives?: number;
  timeLimit: number;
  /** Finish within this many seconds for the third star. */
  par: number;
  /** Parts of your loadout the mission fixes (anything not listed is your choice). */
  forced?: Partial<Loadout>;
  unlocks: UnlockId[];
  credits: number;
  xp: number;
}

export interface ChapterDef { n: number; title: string; blurb: string }

export const CHAPTERS: ChapterDef[] = [
  { n: 1, title: 'COLD BOOT', blurb: 'NEXUS-09 has been dark for forty hours. Vanguard sends one operator in to find out why.' },
  { n: 2, title: 'BREACH PROTOCOL', blurb: 'Spectre contractors hold the facility. Push through the chambers and get the science team out.' },
  { n: 3, title: 'GRAVITY WELL', blurb: 'The reactor is pulling at the walls of the world. Somebody is feeding it on purpose.' },
  { n: 4, title: 'SIGNAL LOST', blurb: 'Command goes silent. Your squad is all that stands between Spectre and the rift core.' },
  { n: 5, title: 'RIFTBREAK', blurb: 'Halden Kross means to open the rift for good. End it at the heart of NEXUS-09.' },
];

/** Starting campaign kit; everything else unlocks through missions. */
export const STORY_START: UnlockId[] = ['vk7', 'knife', 'volt', 'gravity', 'mags'];

const E = (diff: Difficulty, n: number, extra: Partial<SquadMember> = {}): SquadMember[] => Array.from({ length: n }, () => ({ diff, ...extra }));

// Speakers: VARGA = Commander Ilse Varga (Vanguard handler), REYES = Dr. Tomas Reyes (rift physicist),
// KROSS = Halden Kross (Spectre commander), WRAITH = Spectre marksman.
export const MISSIONS: MissionDef[] = [
  // ------------------------------------------------------------------ chapter 1: COLD BOOT
  {
    id: '1-1', chapter: 1, index: 1, title: 'Wake Signal', location: 'Vanguard Staging',
    briefing: ['VARGA: Operator, you are the first boots inside NEXUS-09 since the blackout.', 'VARGA: Spectre contractors are already on site. They are not here to help. Clear the staging area.'],
    debrief: 'Two contractors down and a Spectre sidearm recovered from the floor. Someone planned this.',
    allies: [], enemies: E('easy', 2), objective: { kind: 'kills', count: 3 }, timeLimit: 300, par: 90,
    unlocks: ['p4'], credits: 300, xp: 400,
  },
  {
    id: '1-2', chapter: 1, index: 2, title: 'Sidearm', location: 'South Chamber',
    briefing: ['VARGA: That P4 is a solid backup. Your secondary slot holds it now - switch with 1 and 2.', 'VARGA: Prove it. Three eliminations with the pistol.'],
    debrief: 'The pistol works. The chamber logs show a phase-step rig in a Spectre locker - take it.',
    allies: E('easy', 1), enemies: E('easy', 3), forced: { secondary: 'p4' }, objective: { kind: 'kills', count: 3, src: ['p4'], label: 'P4 eliminations' },
    timeLimit: 300, par: 120, unlocks: ['dash'], credits: 300, xp: 450,
  },
  {
    id: '1-3', chapter: 1, index: 3, title: 'Phase Step', location: 'West Corridor',
    briefing: ['VARGA: Three hostiles are converging on you. You cannot win this fight - outlast it.', 'VARGA: PHASE DASH is on your Q. Keep moving and stay alive for sixty seconds.'],
    debrief: 'You slipped them. Their boots were quieter than yours - we found a set of light-stride plates.',
    allies: [], enemies: E('easy', 3, { pers: 'assault' }), forced: { q: 'dash' }, objective: { kind: 'survive', seconds: 60 }, lives: 3,
    timeLimit: 70, par: 60, unlocks: ['stride'], credits: 350, xp: 500,
  },
  {
    id: '1-4', chapter: 1, index: 4, title: 'Live Wire', location: 'East Chamber',
    briefing: ['REYES: This is Dr. Reyes. I am locked in the east lab. The VOLT emitters still work - they will fry Spectre shield packs.', 'VARGA: Hit two of them with VOLT, then finish them off - any weapon counts if they drop within a few seconds of the shock. Lead your shots.'],
    debrief: 'Reyes is safe for now and hands you a compact Ripper SMG from the lab armoury.',
    allies: E('easy', 1), enemies: E('easy', 3), forced: { q: 'volt' }, objective: { kind: 'kills', count: 2, src: ['volt', 'storm'], label: 'VOLT-shocked eliminations' },
    timeLimit: 300, par: 150, unlocks: ['rk9'], credits: 400, xp: 550,
  },
  {
    id: '1-5', chapter: 1, index: 5, title: 'Lockdown', location: 'South Chamber',
    briefing: ['VARGA: The south chamber controls the blast doors. Hold it for thirty seconds while Reyes reroutes power.', 'VARGA: Enemies inside the zone stop the uplink. Keep it clean.'],
    debrief: 'Doors sealed. Reyes confirms it: the reactor is not failing - it is being overdriven.',
    allies: E('easy', 1), enemies: E('easy', 3), objective: { kind: 'hold', zone: 'cham_s', seconds: 30 },
    timeLimit: 300, par: 110, unlocks: ['mend'], credits: 500, xp: 650,
  },
  // ------------------------------------------------------------------ chapter 2: BREACH PROTOCOL
  {
    id: '2-1', chapter: 2, index: 1, title: 'Field Medic', location: 'Vanguard Staging',
    briefing: ['VARGA: Reinforcements made it in. Two operators are yours.', 'VARGA: MEND heals you and everyone near you. Keep the squad alive and win the skirmish - ten eliminations.'],
    debrief: 'Squad intact. A Spectre breacher dropped a BV-12 - brutal up close.',
    allies: E('normal', 2), enemies: E('normal', 3), forced: { e: 'mend' }, objective: { kind: 'teamScore', count: 10 },
    timeLimit: 420, par: 200, unlocks: ['bv12'], credits: 450, xp: 650,
  },
  {
    id: '2-2', chapter: 2, index: 2, title: 'Close Quarters', location: 'FOUNDRY · Casting Hall', map: 'foundry',
    briefing: ['VARGA: Spectre fell back to the FOUNDRY smelting works. The casting hall is all corners - take the BV-12 and clear it.', 'VARGA: Six eliminations. Get close and make each shot count.'],
    debrief: 'Clear. Their quartermaster carried quick-release mag clamps - reloads and swaps are faster now.',
    allies: E('normal', 1), enemies: E('normal', 4, { loadout: { primary: 'rk9' } }), forced: { primary: 'bv12' }, objective: { kind: 'kills', count: 6 },
    timeLimit: 360, par: 180, unlocks: ['hands'], credits: 500, xp: 700,
  },
  {
    id: '2-3', chapter: 2, index: 3, title: 'Silent Running', location: 'West Chamber',
    briefing: ['VARGA: Gunfire will bring the whole garrison. Knife only for the kills that matter.', 'VARGA: Two knife eliminations. Use the pistol only if you must.'],
    debrief: 'Two sentries never knew you were there. One of them carried ARC MINE charges.',
    allies: [], enemies: E('normal', 2, { pers: 'defender' }), forced: { primary: 'p4', secondary: 'knife' }, objective: { kind: 'kills', count: 2, src: ['knife'], label: 'knife eliminations' },
    lives: 3, timeLimit: 300, par: 150, unlocks: ['mine'], credits: 550, xp: 750,
  },
  {
    id: '2-4', chapter: 2, index: 4, title: 'Tripwire', location: 'FOUNDRY · Furnace Row', map: 'foundry',
    briefing: ['VARGA: An assault squad is coming down the FOUNDRY furnace rows. They always take the same corridor.', 'VARGA: ARC MINE on Q. Two eliminations with mines - a mine-hit enemy you finish off right after counts too.'],
    debrief: 'The corridor is quiet. You recover a BX-3 Tribolt from the wreckage.',
    allies: E('normal', 1), enemies: E('normal', 4, { pers: 'assault' }), forced: { q: 'mine' }, objective: { kind: 'kills', count: 2, src: ['mine'], label: 'mine eliminations' },
    timeLimit: 360, par: 200, unlocks: ['bx3'], credits: 550, xp: 750,
  },
  {
    id: '2-5', chapter: 2, index: 5, title: 'Breach', location: 'North Chamber',
    briefing: ['REYES: The science team is behind the north chamber bulkhead. I need forty seconds on the panel.', 'VARGA: Hold the north chamber. Spectre will throw everything at you.'],
    debrief: 'Science team extracted. Reyes found a cloaking prototype in their lab - SHROUD.',
    allies: E('normal', 2), enemies: E('normal', 4), objective: { kind: 'hold', zone: 'cham_n', seconds: 40 },
    timeLimit: 360, par: 170, unlocks: ['shroud'], credits: 700, xp: 900,
  },
  // ------------------------------------------------------------------ chapter 3: GRAVITY WELL
  {
    id: '3-1', chapter: 3, index: 1, title: 'Ghost Protocol', location: 'West Walkway',
    briefing: ['REYES: SHROUD bends light around you. Beyond seven metres you are nearly invisible - until you fire.', 'VARGA: Four eliminations. Three lives. Pick your moments.'],
    debrief: 'Ghost work done. A Spectre marksman rifle was left on the walkway - the LS-3 Lancer.',
    allies: [], enemies: E('normal', 3), forced: { e: 'shroud' }, objective: { kind: 'kills', count: 4 }, lives: 3,
    timeLimit: 360, par: 160, unlocks: ['ls3'], credits: 650, xp: 850,
  },
  {
    id: '3-2', chapter: 3, index: 2, title: 'Long Watch', location: 'HELIX ARRAY · Sniper Decks', map: 'helix',
    briefing: ['VARGA: Spectre is moving reactor parts through the HELIX ARRAY in orbit. Take a sniper deck and overwatch from range.', 'VARGA: Five eliminations with the LS-3. Right-click for the scope.'],
    debrief: 'Convoy stopped. A combat stim injector turns up in the cargo.',
    allies: E('normal', 2), enemies: E('normal', 4), forced: { primary: 'ls3' }, objective: { kind: 'kills', count: 5, src: ['ls3'], label: 'LS-3 eliminations' },
    timeLimit: 420, par: 220, unlocks: ['stim'], credits: 700, xp: 900,
  },
  {
    id: '3-3', chapter: 3, index: 3, title: 'Wraith', location: 'Spectre Staging',
    briefing: ['WRAITH: Vanguard. I have watched you through my scope for three days.', 'VARGA: That is Wraith, their best marksman. Eliminate Wraith three times - the respawn rigs will not save them forever.'],
    debrief: 'Wraith withdraws. Their heavy weapons crate is now yours: the HX-2 Hailstorm.',
    allies: [], enemies: [{ name: 'Wraith', diff: 'normal', pers: 'defender', loadout: { primary: 'ls3', secondary: 'p4', q: 'mine', e: 'shroud', gear: 'stim' } }],
    objective: { kind: 'kills', count: 3, target: 'Wraith', label: 'Wraith eliminated' }, lives: 6, timeLimit: 420, par: 200,
    unlocks: ['hx2'], credits: 800, xp: 1000,
  },
  {
    id: '3-4', chapter: 3, index: 4, title: 'Storm Front', location: 'Reactor Pit',
    briefing: ['REYES: VOLT plus GRAVITY - fire both together and they fuse into a STORM WELL.', 'VARGA: Catch two of them in a STORM WELL and finish them. Press F, or Q and E together, when both are ready.'],
    debrief: 'The storm caught them all. Reyes says the reactor answered the storm - that is not supposed to happen.',
    allies: E('normal', 1), enemies: E('normal', 4), forced: { q: 'volt', e: 'gravity' }, objective: { kind: 'kills', count: 2, src: ['storm'], label: 'STORM WELL eliminations (caught in the storm)' },
    timeLimit: 480, par: 260, unlocks: [], credits: 900, xp: 1000,
  },
  {
    id: '3-5', chapter: 3, index: 5, title: 'The Well', location: 'Reactor Pit',
    briefing: ['REYES: Spectre is overdriving the reactor from the pit. If we hold it for forty-five seconds I can vent the core.', 'VARGA: Mind the plasma in the centre. Hold the pit.'],
    debrief: 'The core vents. Then every channel goes silent at once.',
    allies: E('normal', 2), enemies: E('hard', 4), objective: { kind: 'hold', zone: 'pit', seconds: 45 },
    timeLimit: 420, par: 200, unlocks: [], credits: 1000, xp: 1200,
  },
  // ------------------------------------------------------------------ chapter 4: SIGNAL LOST
  {
    id: '4-1', chapter: 4, index: 1, title: 'Arsenal Drill', location: 'Whole facility',
    briefing: ['VARGA (recording): If you hear this, command is down. Use whatever you find.', 'Every kill hands you the next gun on the rack. Finish the ladder with a knife kill before they do.'],
    debrief: 'Every weapon in the armoury, mastered. The recording ends in static.',
    mode: 'arsenal', allies: E('hard', 1), enemies: E('hard', 2), objective: { kind: 'arsenal' },
    timeLimit: 480, par: 240, unlocks: [], credits: 900, xp: 1200,
  },
  {
    id: '4-2', chapter: 4, index: 2, title: 'Outnumbered', location: 'CRYO-7 · Vanguard Airlock', map: 'cryo7',
    briefing: ['REYES: They found our fallback in the CRYO-7 vault airlock. Four of them. Two of us.', 'REYES: Hold on for ninety seconds - the evac lift is coming.'],
    debrief: 'The lift arrives scorched but working.',
    allies: E('hard', 1), enemies: E('normal', 4), objective: { kind: 'survive', seconds: 90 }, lives: 4,
    timeLimit: 100, par: 90, unlocks: [], credits: 1000, xp: 1300,
  },
  {
    id: '4-3', chapter: 4, index: 3, title: 'High Ground', location: 'West Walkway',
    briefing: ['REYES: The relay on the west walkway can reach command. Hold it for forty-five seconds.'],
    debrief: 'A voice through the static: Varga. Alive.',
    allies: E('hard', 2), enemies: E('hard', 4), objective: { kind: 'hold', zone: 'walk_w', seconds: 45 },
    timeLimit: 420, par: 220, unlocks: [], credits: 1000, xp: 1300,
  },
  {
    id: '4-4', chapter: 4, index: 4, title: 'Low Orbit', location: 'HELIX ARRAY · Open decks', map: 'helix',
    briefing: ['REYES: The rift is bleeding gravity out across the HELIX ARRAY. Everything is floating - and it is a long way down.', 'VARGA: Fight in it. Fifteen eliminations.'],
    debrief: 'Gravity slams back to normal. The rift is getting stronger.',
    mode: 'lowgrav', allies: E('hard', 2), enemies: E('hard', 3), objective: { kind: 'teamScore', count: 15 },
    timeLimit: 480, par: 260, unlocks: [], credits: 1100, xp: 1400,
  },
  {
    id: '4-5', chapter: 4, index: 5, title: 'Bridge Burn', location: 'Reactor Bridge',
    briefing: ['VARGA: Kross is crossing the reactor bridge with the rift key. Take that bridge and hold it for fifty seconds.'],
    debrief: 'Kross escapes into the core with the key. Varga sends you the Warden armour of her old unit.',
    allies: E('hard', 3), enemies: E('hard', 5), objective: { kind: 'hold', zone: 'bridge', seconds: 50 },
    timeLimit: 480, par: 260, unlocks: ['armor:warden'], credits: 1300, xp: 1600,
  },
  // ------------------------------------------------------------------ chapter 5: RIFTBREAK
  {
    id: '5-1', chapter: 5, index: 1, title: 'Overload', location: 'Whole facility',
    briefing: ['REYES: The rift is charging every power cell. Your abilities recharge almost instantly.', 'VARGA: Use it. Twenty eliminations.'],
    debrief: 'The overload passes. Kross is opening the final lock.',
    mode: 'overcharge', allies: E('hard', 2), enemies: E('normal', 3), objective: { kind: 'teamScore', count: 20 },
    timeLimit: 480, par: 280, unlocks: [], credits: 1200, xp: 1600,
  },
  {
    id: '5-2', chapter: 5, index: 2, title: 'Hunter-Killers', location: 'CRYO-7 · Tank Halls', map: 'cryo7',
    briefing: ['VARGA: Kross has unleashed his hunter-killer team in the CRYO-7 tank halls. Elite operators. No mistakes.', 'VARGA: Eight eliminations. Five lives.'],
    debrief: 'The hunters are broken. The path to the core is open.',
    allies: E('hard', 3), enemies: [...E('elite', 2), ...E('hard', 1)], objective: { kind: 'kills', count: 8 }, lives: 5,
    timeLimit: 480, par: 280, unlocks: [], credits: 1400, xp: 1800,
  },
  {
    id: '5-3', chapter: 5, index: 3, title: 'Last Line', location: 'South Chamber',
    briefing: ['REYES: I need two minutes to build a counter-field. Do not let them reach me.'],
    debrief: 'The counter-field hums to life. Reyes can close the rift - if Kross falls.',
    allies: E('hard', 2), enemies: [...E('normal', 3), ...E('hard', 1)], objective: { kind: 'survive', seconds: 120 }, lives: 5,
    timeLimit: 130, par: 120, unlocks: [], credits: 1400, xp: 1800,
  },
  {
    id: '5-4', chapter: 5, index: 4, title: 'Kross', location: 'Spectre Staging',
    briefing: ['KROSS: You have been very persistent. The rift does not care.', 'VARGA: Eliminate Halden Kross three times. His guards will cover him.'],
    debrief: 'Kross drops the rift key. The core begins to collapse.',
    allies: E('hard', 2), enemies: [{ name: 'Halden Kross', diff: 'hard', pers: 'assault', loadout: { primary: 'hx2', secondary: 'bv12', q: 'dash', e: 'mend', gear: 'stim' } }, ...E('hard', 3)],
    objective: { kind: 'kills', count: 3, target: 'Halden Kross', label: 'Kross eliminated' }, lives: 6, timeLimit: 480, par: 300,
    unlocks: [], credits: 1600, xp: 2000,
  },
  {
    id: '5-5', chapter: 5, index: 5, title: 'Riftbreak', location: 'NEXUS-09',
    briefing: ['REYES: The core is collapsing and Spectre will not let us leave. This is everything they have left.', 'VARGA: Every Vanguard operator in the facility is with you. Twenty-five eliminations. Break the rift.'],
    debrief: 'The rift closes with a sound like the world exhaling. NEXUS-09 falls silent - this time, for good. Reyes engraves the Relic finish on your rifle.',
    allies: E('hard', 4), enemies: [...E('elite', 2), ...E('hard', 3)], objective: { kind: 'teamScore', count: 25 },
    timeLimit: 600, par: 360, unlocks: ['skin:relic'], credits: 2500, xp: 3000,
  },
];

/** Campaign difficulty: shifts every enemy's skill down or up one step. Allies are unchanged. */
export type StoryDifficulty = 'recruit' | 'operative' | 'veteran';
export const STORY_DIFFICULTY: Record<StoryDifficulty, { name: string; shift: number; blurb: string }> = {
  recruit: { name: 'Recruit', shift: -1, blurb: 'Enemies are one skill step weaker. Same rewards.' },
  operative: { name: 'Operative', shift: 0, blurb: 'The intended challenge.' },
  veteran: { name: 'Veteran', shift: 1, blurb: 'Enemies are one skill step stronger.' },
};
const LADDER: Difficulty[] = ['easy', 'normal', 'hard', 'elite'];
export const shiftDifficulty = (d: Difficulty, shift: number): Difficulty => LADDER[Math.max(0, Math.min(3, LADDER.indexOf(d) + shift))];

export const missionById = (id: string) => MISSIONS.find((m) => m.id === id);

export function objectiveText(o: Objective): string {
  switch (o.kind) {
    case 'kills': return o.target ? `Eliminate ${o.target} ${o.count} times` : `${o.count} ${o.label ?? 'eliminations'}`;
    case 'survive': return `Survive for ${o.seconds} seconds`;
    case 'hold': return `Hold the zone for ${o.seconds} seconds`;
    case 'teamScore': return `Your team reaches ${o.count} eliminations`;
    case 'arsenal': return 'Win the Arsenal Run';
  }
}
