// Central gameplay tuning. Humans and bots read the exact same values:
// difficulty never changes health, damage, cooldowns or ammo.

export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;

export const PLAYER = {
  radius: 0.4,
  height: 1.8,
  eyeHeight: 1.6,
  walkSpeed: 6.2,
  sprintSpeed: 9.0,
  aimSpeed: 3.8,
  groundAccel: 70,
  airAccel: 14,
  friction: 12,
  gravity: 22,
  jumpVelocity: 7.4,
  stepHeight: 0.55,
  snapDown: 0.65,
  maxHealth: 100,
  regenDelay: 5,
  regenRate: 15,
  respawnTime: 4,
  spawnProtection: 1.5,
  // hitboxes (relative to feet)
  bodyRadius: 0.42,
  bodyTop: 1.42,
  headY: 1.6,
  headRadius: 0.24,
  // crouching: slower, steadier, and eye / head / body hitboxes drop (collision size is unchanged)
  crouchSpeed: 3.3,
  crouchDrop: 0.5,
  crouchTime: 0.15,
  crouchSpread: 0.75,
} as const;

export interface WeaponDef {
  id: string; name: string;
  damage: number; headMultiplier: number;
  fireInterval: number; magSize: number; reserveAmmo: number; reloadTime: number;
  falloffStart: number; falloffEnd: number; falloffMin: number; range: number;
  spreadHip: number; spreadAim: number; spreadPerShot: number; spreadMax: number;
  spreadRecovery: number; spreadMove: number; spreadAir: number;
}

/** VK-7 Pulse Rifle - the standard-issue automatic rifle. Angles in degrees. */
export const RIFLE: WeaponDef = {
  id: 'vk7', name: 'VK-7 Pulse Rifle',
  damage: 17, headMultiplier: 1.6,
  fireInterval: 0.1, magSize: 30, reserveAmmo: 180, reloadTime: 1.9,
  falloffStart: 28, falloffEnd: 60, falloffMin: 0.65, range: 120,
  spreadHip: 0.9, spreadAim: 0.25, spreadPerShot: 0.22, spreadMax: 3.2,
  spreadRecovery: 9, spreadMove: 1.2, spreadAir: 3.5,
};

export const POWERS = {
  volt: {
    name: 'VOLT', cooldown: 8, speed: 48, life: 1.6, radius: 0.45,
    directDamage: 50, splashDamage: 20, splashRadius: 3, disruptTime: 3,
  },
  gravity: {
    name: 'GRAVITY', cooldown: 12, speed: 26, life: 1.3, radius: 0.35,
    damage: 10, pullRadius: 7, pullDuration: 1.1, pullStrength: 24,
  },
  /** PHASE DASH (Q slot alternative): horizontal burst applied as external velocity. */
  dash: { name: 'PHASE DASH', cooldown: 7, impulse: 18 },
  /** MEND (E slot alternative): instant heal for the caster and teammates in range. */
  mend: { name: 'MEND', cooldown: 16, heal: 40, radius: 7 },
  /** ARC MINE (Q slot): thrown, lands, arms, explodes when an enemy comes close. */
  mine: { name: 'ARC MINE', cooldown: 14, speed: 16, life: 0.9, radius: 0.25, armTime: 0.8, trigger: 2.6, blastRadius: 4, damage: 70, minDamage: 25, lifetime: 30, maxPerPlayer: 2 },
  /** SHROUD (E slot): near-invisibility beyond `range` metres; broken by firing or casting. */
  shroud: { name: 'SHROUD', cooldown: 18, duration: 4, range: 7 },
  stormWell: {
    name: 'STORM WELL', cooldown: 20, speed: 24, life: 1.4, radius: 0.4,
    fieldRadius: 8, duration: 4, pullStrength: 9, chainInterval: 0.5,
    chainDamage: 8, chainMaxTargets: 4,
  },
} as const;

/** refillFrac: share of the weapon's full reserve restored per use. */
export const AMMO_STATION = { refillFrac: 0.5, cooldown: 20, radius: 1.6 } as const;

export const MODE_DEFAULTS = {
  // loadout: seconds to pick a loadout before the countdown (skipped when everyone is ready / no humans)
  teamClash: { teamSize: 2, scoreLimit: 20, timeLimit: 480, warmup: 3, loadout: 30 },
} as const;

export const TEAM_NAMES = ['VANGUARD', 'SPECTRE'] as const;
export const TEAM_COLORS = [0x2fa8ff, 0xff7a1a] as const;
