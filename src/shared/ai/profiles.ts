import type { Difficulty, Personality } from '../sim/types';
import type { EAbility, GearId, Loadout, QAbility, WeaponId } from '../loadout';
import type { Rng } from '../rng';

/**
 * Difficulty only changes how a bot perceives, reacts, aims and decides.
 * It never changes health, damage, ammo, reload speed or ability cooldowns.
 */
export interface DifficultyProfile {
  label: string;
  /** Seconds a target must be continuously seen before the bot reacts [min, max]. */
  reaction: [number, number];
  perceptionInterval: number;
  decisionInterval: number;
  fovDeg: number;
  sightRange: number;
  hearing: number;          // multiplier on sound ranges
  memorySpan: number;       // seconds an unseen enemy is remembered
  aimErrorDeg: number;      // steady-state aim wobble (std dev)
  aimSettle: number;        // seconds to settle after acquiring / flicking
  flickErrorDeg: number;    // extra error right after acquiring a new target
  turnSpeed: number;        // rad/s maximum view rotation
  tracking: number;         // 0..1 how well target motion is compensated
  burst: [number, number];  // shots per burst
  burstPause: [number, number];
  headshotBias: number;     // chance to aim at the head
  coverUse: number;         // 0..1 likelihood to use cover tactically
  flank: number;            // 0..1 flanking competence (0 = never)
  teamwork: number;         // 0..1 callouts, focus fire, regrouping
  calloutDelay: number;     // seconds before a teammate's sighting is shared
  abilitySkill: number;     // 0..1 ability judgement + projectile lead
  abilityInterval: number;  // seconds between ability evaluations
  strafe: number;           // 0..1 combat movement quality
  dangerAwareness: number;  // 0..1 weight of the danger map in route choice
  decisionNoise: number;    // random noise added to utility scores
  smartReload: number;      // 0..1 chance to reload proactively when safe
  aimDownSights: number;    // 0..1 likelihood of using ADS at range
}

export const DIFFICULTY: Record<Difficulty, DifficultyProfile> = {
  easy: {
    label: 'EASY', reaction: [0.6, 0.9], perceptionInterval: 0.3, decisionInterval: 0.9,
    fovDeg: 90, sightRange: 45, hearing: 0.55, memorySpan: 3,
    aimErrorDeg: 3.6, aimSettle: 1.0, flickErrorDeg: 10, turnSpeed: 3.2, tracking: 0.3,
    burst: [3, 6], burstPause: [0.35, 0.65], headshotBias: 0,
    coverUse: 0.2, flank: 0, teamwork: 0.1, calloutDelay: 99, abilitySkill: 0.25, abilityInterval: 1.2,
    strafe: 0.2, dangerAwareness: 0, decisionNoise: 0.3, smartReload: 0.1, aimDownSights: 0.2,
  },
  normal: {
    label: 'NORMAL', reaction: [0.38, 0.52], perceptionInterval: 0.2, decisionInterval: 0.55,
    fovDeg: 105, sightRange: 60, hearing: 0.8, memorySpan: 5,
    aimErrorDeg: 2.3, aimSettle: 0.65, flickErrorDeg: 7, turnSpeed: 5, tracking: 0.6,
    burst: [4, 8], burstPause: [0.25, 0.45], headshotBias: 0.1,
    coverUse: 0.6, flank: 0.35, teamwork: 0.5, calloutDelay: 1.4, abilitySkill: 0.55, abilityInterval: 0.8,
    strafe: 0.5, dangerAwareness: 0.5, decisionNoise: 0.18, smartReload: 0.5, aimDownSights: 0.5,
  },
  hard: {
    label: 'HARD', reaction: [0.25, 0.34], perceptionInterval: 0.15, decisionInterval: 0.4,
    fovDeg: 115, sightRange: 75, hearing: 1, memorySpan: 7,
    aimErrorDeg: 1.5, aimSettle: 0.45, flickErrorDeg: 5, turnSpeed: 7.5, tracking: 0.82,
    burst: [5, 10], burstPause: [0.15, 0.3], headshotBias: 0.22,
    coverUse: 0.85, flank: 0.85, teamwork: 0.8, calloutDelay: 0.9, abilitySkill: 0.8, abilityInterval: 0.55,
    strafe: 0.8, dangerAwareness: 0.8, decisionNoise: 0.1, smartReload: 0.85, aimDownSights: 0.8,
  },
  elite: {
    label: 'ELITE', reaction: [0.19, 0.26], perceptionInterval: 0.1, decisionInterval: 0.3,
    fovDeg: 120, sightRange: 85, hearing: 1, memorySpan: 9,
    aimErrorDeg: 1.05, aimSettle: 0.35, flickErrorDeg: 4, turnSpeed: 9.5, tracking: 0.93,
    burst: [6, 12], burstPause: [0.1, 0.25], headshotBias: 0.35,
    coverUse: 1, flank: 1, teamwork: 1, calloutDelay: 0.5, abilitySkill: 1, abilityInterval: 0.4,
    strafe: 1, dangerAwareness: 1, decisionNoise: 0.05, smartReload: 1, aimDownSights: 0.9,
  },
};

/** Personality shapes what a bot wants to do; difficulty shapes how well it does it. */
export interface PersonalityProfile {
  label: string;
  aggression: number;      // 0..1 willingness to push and duel
  preferredRange: number;  // metres
  coverBias: number;
  flankBias: number;
  holdBias: number;        // likes holding positions
  teamBias: number;        // likes staying close to teammates
  retreatHealth: number;   // health fraction at which retreating is attractive
  abilityAggro: number;    // uses abilities to start fights
  highGround: number;      // preference for elevated positions
}

export const PERSONALITY: Record<Personality, PersonalityProfile> = {
  assault: { label: 'ASSAULT', aggression: 0.9, preferredRange: 11, coverBias: 0.3, flankBias: 0.2, holdBias: 0.05, teamBias: 0.2, retreatHealth: 0.22, abilityAggro: 0.9, highGround: 0.2 },
  defender: { label: 'DEFENDER', aggression: 0.3, preferredRange: 26, coverBias: 0.95, flankBias: 0.05, holdBias: 0.95, teamBias: 0.45, retreatHealth: 0.45, abilityAggro: 0.3, highGround: 0.8 },
  tactical: { label: 'TACTICAL', aggression: 0.5, preferredRange: 18, coverBias: 0.6, flankBias: 0.95, holdBias: 0.15, teamBias: 0.15, retreatHealth: 0.4, abilityAggro: 0.5, highGround: 0.5 },
  support: { label: 'SUPPORT', aggression: 0.45, preferredRange: 17, coverBias: 0.6, flankBias: 0.1, holdBias: 0.2, teamBias: 0.95, retreatHealth: 0.38, abilityAggro: 0.4, highGround: 0.3 },
};

export const PERSONALITIES: Personality[] = ['assault', 'defender', 'tactical', 'support'];
export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard', 'elite'];

const CALLSIGNS = [
  'Kestrel', 'Ion', 'Vex', 'Halcyon', 'Rook', 'Cipher', 'Nova', 'Talon', 'Ember', 'Quill',
  'Strix', 'Onyx', 'Jolt', 'Mirage', 'Basalt', 'Aster', 'Wraith', 'Pike', 'Sable', 'Flux',
];

export function botName(index: number): string {
  return CALLSIGNS[index % CALLSIGNS.length] + (index >= CALLSIGNS.length ? `-${Math.floor(index / CALLSIGNS.length) + 1}` : '');
}

/** Loadout a bot picks for its personality (with some variety). Bots never get options humans lack. */
export function botLoadout(p: Personality, rng: Rng): Loadout {
  const pick = <T,>(a: T, b: T, chanceA: number) => (rng.next() < chanceA ? a : b);
  switch (p) {
    case 'assault': return {
      primary: pick<WeaponId>('bv12', pick<WeaponId>('rk9', 'hx2', 0.7), 0.4), secondary: pick<WeaponId>('knife', 'p4', 0.6),
      q: pick<QAbility>('dash', 'volt', 0.6), e: pick<EAbility>('gravity', 'shroud', 0.7), gear: pick<GearId>('stride', 'hands', 0.6),
    };
    case 'defender': return {
      primary: pick<WeaponId>('ls3', pick<WeaponId>('bx3', 'vk7', 0.5), 0.55), secondary: pick<WeaponId>('p4', 'rk9', 0.6),
      q: pick<QAbility>('mine', 'volt', 0.5), e: pick<EAbility>('gravity', 'mend', 0.8), gear: 'mags',
    };
    case 'tactical': return {
      primary: pick<WeaponId>('vk7', pick<WeaponId>('bx3', 'rk9', 0.5), 0.5), secondary: pick<WeaponId>('knife', 'p4', 0.5),
      q: pick<QAbility>('volt', 'dash', 0.7), e: pick<EAbility>('gravity', 'shroud', 0.6), gear: 'hands',
    };
    default: return {
      primary: pick<WeaponId>('vk7', 'hx2', 0.7), secondary: pick<WeaponId>('p4', 'knife', 0.5),
      q: pick<QAbility>('volt', 'mine', 0.7), e: pick<EAbility>('mend', 'gravity', 0.7), gear: 'stim',
    };
  }
}
