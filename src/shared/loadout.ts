// Loadouts: primary + secondary weapon, two ability slots and a gear perk. Humans and bots
// choose from the same options and every value here applies identically to both.
import type { WeaponDef } from './config';
import { RIFLE } from './config';

export type WeaponId = 'vk7' | 'rk9' | 'ls3' | 'bv12' | 'bx3' | 'hx2' | 'p4' | 'knife';
export type QAbility = 'volt' | 'dash' | 'mine';
export type EAbility = 'gravity' | 'mend' | 'shroud';
export type GearId = 'mags' | 'hands' | 'stim' | 'stride';

export interface Loadout { primary: WeaponId; secondary: WeaponId; q: QAbility; e: EAbility; gear: GearId }

export type SightKind = 'holo' | 'scope' | 'iron' | 'none';

export interface WeaponSpec extends WeaponDef {
  id: WeaponId;
  short: string;
  role: string;
  /** Pellets per shot (shotgun); damage is per pellet. */
  pellets: number;
  /** One shot (or burst) per trigger press. */
  semiAuto: boolean;
  /** Rounds per burst (1 = no burst) and the gap between burst rounds. */
  burst: number;
  burstGap: number;
  /** Melee weapon: no ammo, short range, wider hit volume. */
  melee: boolean;
  /** Optical zoom while aiming down sights. */
  adsZoom: number;
  /** Seconds to fully raise the sights (client animation). */
  adsTime: number;
  /** Seconds after switching to this weapon before it can fire. */
  drawTime: number;
  /** Movement speed multiplier while holding this weapon. */
  moveMul: number;
  sight: SightKind;
  /** Client visual recoil strength. */
  kick: number;
  /** Shop price in credits (0 = owned from the start). */
  price: number;
}

const base = { pellets: 1, semiAuto: false, burst: 1, burstGap: 0, melee: false, drawTime: 0.45, price: 0 };

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  vk7: {
    ...RIFLE, ...base, id: 'vk7', short: 'VK-7', role: 'Assault rifle · all-rounder',
    adsZoom: 1.4, adsTime: 0.2, moveMul: 1, sight: 'holo', kick: 1,
  },
  rk9: {
    ...base, id: 'rk9', name: 'RK-9 Ripper', short: 'RK-9', role: 'SMG · close range, fast handling',
    damage: 13, headMultiplier: 1.5, fireInterval: 0.068, magSize: 36, reserveAmmo: 216, reloadTime: 1.6,
    falloffStart: 14, falloffEnd: 34, falloffMin: 0.55, range: 90,
    spreadHip: 1.2, spreadAim: 0.55, spreadPerShot: 0.18, spreadMax: 3.6, spreadRecovery: 11, spreadMove: 0.5, spreadAir: 2.2,
    adsZoom: 1.2, adsTime: 0.14, drawTime: 0.35, moveMul: 1.06, sight: 'holo', kick: 0.7, price: 1500,
  },
  ls3: {
    ...base, id: 'ls3', name: 'LS-3 Lancer', short: 'LS-3', role: 'Marksman rifle · long range, semi-auto',
    damage: 48, headMultiplier: 1.8, fireInterval: 0.36, magSize: 10, reserveAmmo: 60, reloadTime: 2.3,
    falloffStart: 60, falloffEnd: 110, falloffMin: 0.85, range: 160,
    spreadHip: 3.0, spreadAim: 0.04, spreadPerShot: 1.4, spreadMax: 4, spreadRecovery: 6, spreadMove: 2.2, spreadAir: 5,
    semiAuto: true, adsZoom: 3, adsTime: 0.3, drawTime: 0.6, moveMul: 0.94, sight: 'scope', kick: 2.4, price: 2500,
  },
  bv12: {
    ...base, id: 'bv12', name: 'BV-12 Breacher', short: 'BV-12', role: 'Shotgun · devastating up close',
    damage: 12, headMultiplier: 1.25, fireInterval: 0.75, magSize: 6, reserveAmmo: 36, reloadTime: 2.4,
    falloffStart: 7, falloffEnd: 20, falloffMin: 0.3, range: 45,
    spreadHip: 4.2, spreadAim: 3.2, spreadPerShot: 0, spreadMax: 0, spreadRecovery: 10, spreadMove: 0.6, spreadAir: 1.5,
    pellets: 8, semiAuto: true, adsZoom: 1.15, adsTime: 0.18, moveMul: 1.02, sight: 'holo', kick: 2, price: 2000,
  },
  bx3: {
    ...base, id: 'bx3', name: 'BX-3 Tribolt', short: 'BX-3', role: 'Burst rifle · 3-round bursts, precise',
    damage: 21, headMultiplier: 1.6, fireInterval: 0.34, magSize: 27, reserveAmmo: 162, reloadTime: 2.0,
    falloffStart: 32, falloffEnd: 70, falloffMin: 0.7, range: 130,
    spreadHip: 1.0, spreadAim: 0.12, spreadPerShot: 0.12, spreadMax: 1.6, spreadRecovery: 8, spreadMove: 1.1, spreadAir: 3.5,
    semiAuto: true, burst: 3, burstGap: 0.06, adsZoom: 1.6, adsTime: 0.22, moveMul: 0.98, sight: 'holo', kick: 1.2, price: 2200,
  },
  hx2: {
    ...base, id: 'hx2', name: 'HX-2 Hailstorm', short: 'HX-2', role: 'LMG · huge magazine, slow handling',
    damage: 15, headMultiplier: 1.4, fireInterval: 0.085, magSize: 70, reserveAmmo: 210, reloadTime: 3.6,
    falloffStart: 30, falloffEnd: 65, falloffMin: 0.65, range: 120,
    spreadHip: 1.6, spreadAim: 0.4, spreadPerShot: 0.12, spreadMax: 3.4, spreadRecovery: 6, spreadMove: 1.8, spreadAir: 4,
    adsZoom: 1.35, adsTime: 0.34, drawTime: 0.7, moveMul: 0.9, sight: 'holo', kick: 1.1, price: 2800,
  },
  p4: {
    ...base, id: 'p4', name: 'P4 Sidearm', short: 'P4', role: 'Pistol · quick backup',
    damage: 24, headMultiplier: 1.6, fireInterval: 0.16, magSize: 12, reserveAmmo: 72, reloadTime: 1.3,
    falloffStart: 18, falloffEnd: 40, falloffMin: 0.6, range: 80,
    spreadHip: 1.1, spreadAim: 0.35, spreadPerShot: 0.5, spreadMax: 2.6, spreadRecovery: 9, spreadMove: 0.6, spreadAir: 2.5,
    semiAuto: true, adsZoom: 1.25, adsTime: 0.12, drawTime: 0.25, moveMul: 1.04, sight: 'iron', kick: 1.3, price: 800,
  },
  knife: {
    ...base, id: 'knife', name: 'Combat Knife', short: 'KNIFE', role: 'Melee · two slashes down an enemy',
    damage: 55, headMultiplier: 1.2, fireInterval: 0.55, magSize: 0, reserveAmmo: 0, reloadTime: 0,
    falloffStart: 99, falloffEnd: 100, falloffMin: 1, range: 2.3,
    spreadHip: 0, spreadAim: 0, spreadPerShot: 0, spreadMax: 0, spreadRecovery: 1, spreadMove: 0, spreadAir: 0,
    melee: true, adsZoom: 1, adsTime: 0.1, drawTime: 0.2, moveMul: 1.1, sight: 'none', kick: 0.6,
  },
};

export const WEAPON_IDS: WeaponId[] = ['vk7', 'rk9', 'ls3', 'bv12', 'bx3', 'hx2', 'p4', 'knife'];
/** Guns that can go in the primary slot. */
export const PRIMARY_IDS = WEAPON_IDS.filter((w) => w !== 'knife');
export const Q_ABILITIES: QAbility[] = ['volt', 'dash', 'mine'];
export const E_ABILITIES: EAbility[] = ['gravity', 'mend', 'shroud'];
export const GEAR_IDS: GearId[] = ['mags', 'hands', 'stim', 'stride'];

export const ABILITY_INFO: Record<QAbility | EAbility, { name: string; desc: string }> = {
  volt: { name: 'VOLT', desc: 'Energy bolt. A direct hit disrupts enemy abilities for 3s. Fuses with GRAVITY.' },
  dash: { name: 'PHASE DASH', desc: 'Instant burst of movement in the direction you are moving.' },
  mine: { name: 'ARC MINE', desc: 'Throw a proximity mine that explodes when an enemy comes close (max 2).' },
  gravity: { name: 'GRAVITY', desc: 'Grenade that pulls nearby enemies together. Fuses with VOLT.' },
  mend: { name: 'MEND', desc: 'Repair pulse: heals you and nearby teammates.' },
  shroud: { name: 'SHROUD', desc: 'Near-invisibility for 4s beyond 7m. Firing or using a power breaks it.' },
};

export const GEAR: Record<GearId, { name: string; desc: string }> = {
  mags: { name: 'EXTENDED MAGS', desc: '+30% magazine size' },
  hands: { name: 'QUICK HANDS', desc: '30% faster reloads and weapon swaps' },
  stim: { name: 'STIM REGEN', desc: 'Health starts regenerating after 3s instead of 5s' },
  stride: { name: 'LIGHT STRIDE', desc: '+6% move speed, quieter footsteps' },
};

export const DEFAULT_LOADOUT: Loadout = { primary: 'vk7', secondary: 'knife', q: 'volt', e: 'gravity', gear: 'mags' };

/** STORM WELL needs both fusion-capable powers equipped. */
export const canFuse = (l: Loadout) => l.q === 'volt' && l.e === 'gravity';

export const weaponIn = (l: Loadout, slot: number): WeaponId => (slot === 1 ? l.secondary : l.primary);
/** Effective magazine size including gear. */
export const magSize = (l: Loadout, slot = 0) => Math.round(WEAPONS[weaponIn(l, slot)].magSize * (l.gear === 'mags' ? 1.3 : 1));
export const reloadTime = (l: Loadout, slot = 0) => WEAPONS[weaponIn(l, slot)].reloadTime * (l.gear === 'hands' ? 0.7 : 1);
export const drawTime = (l: Loadout, slot = 0) => WEAPONS[weaponIn(l, slot)].drawTime * (l.gear === 'hands' ? 0.7 : 1);
export const regenDelay = (l: Loadout, base: number) => (l.gear === 'stim' ? 3 : base);
export const speedMul = (l: Loadout, slot = 0) => WEAPONS[weaponIn(l, slot)].moveMul * (l.gear === 'stride' ? 1.06 : 1);

/** Pack into an integer for snapshots / messages: 3+3+2+2+2 bits. */
export function encodeLoadout(l: Loadout): number {
  return WEAPON_IDS.indexOf(l.primary) | (WEAPON_IDS.indexOf(l.secondary) << 3) | (Q_ABILITIES.indexOf(l.q) << 6) |
    (E_ABILITIES.indexOf(l.e) << 8) | (GEAR_IDS.indexOf(l.gear) << 10);
}

/** Unpack and validate a loadout code. Anything invalid falls back to a legal default. */
export function decodeLoadout(code: unknown, sanitize = true): Loadout {
  if (typeof code !== 'number' || !Number.isInteger(code) || code < 0 || code >= 1 << 12) return { ...DEFAULT_LOADOUT };
  const l: Loadout = {
    primary: WEAPON_IDS[code & 7], secondary: WEAPON_IDS[(code >> 3) & 7],
    q: Q_ABILITIES[(code >> 6) & 3] ?? 'volt', e: E_ABILITIES[(code >> 8) & 3] ?? 'gravity', gear: GEAR_IDS[(code >> 10) & 3],
  };
  return sanitize ? sanitizeLoadout(l) : l;
}

/** Enforce slot rules: no knife as primary, no duplicate weapon in both slots. */
export function sanitizeLoadout(l: Loadout): Loadout {
  const out = { ...l };
  if (out.primary === 'knife') out.primary = 'vk7';
  if (out.secondary === out.primary) out.secondary = 'knife';
  return out;
}
