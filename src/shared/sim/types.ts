import type { Vec3 } from '../math';
import type { Loadout } from '../loadout';

/**
 * One frame of player intent. Humans (keyboard/mouse, controller, touch) and bots
 * both produce exactly this structure; the simulation treats them identically.
 */
export interface InputCmd {
  seq: number;
  /** Local movement: -1..1 strafe (right +), -1..1 forward (+). */
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  jump: boolean;
  /** Held: crouch (slower, steadier aim, lower hitbox). */
  crouch?: boolean;
  sprint: boolean;
  aim: boolean;
  fire: boolean;
  reload: boolean;
  volt: boolean;
  gravity: boolean;
  /** Explicit fusion key (both VOLT and GRAVITY must be ready). */
  fuse: boolean;
  /** Selected weapon slot: 0 primary, 1 secondary. */
  slot: number;
  /** Server tick the client was viewing (for lag compensation). */
  viewTick?: number;
}

export const emptyInput = (): InputCmd => ({
  seq: 0, moveX: 0, moveZ: 0, yaw: 0, pitch: 0,
  jump: false, crouch: false, sprint: false, aim: false, fire: false, reload: false,
  volt: false, gravity: false, fuse: false, slot: 0,
});

export type ControllerKind = 'human' | 'bot';
export type Personality = 'assault' | 'defender' | 'tactical' | 'support';
export type Difficulty = 'easy' | 'normal' | 'hard' | 'elite';

export interface WeaponState {
  ammo: number;
  reserve: number;
  reloadTimer: number; // >0 while reloading
  fireTimer: number;   // time until next shot allowed
  bloom: number;       // current extra spread (deg)
  /** Semi-auto weapons: set when a shot fired, cleared when the trigger is released. */
  latched: boolean;
  /** Rounds left in the current burst (burst weapons). */
  burstLeft: number;
}

export interface PowerState {
  /** Cooldown of the Q slot ability (VOLT or PHASE DASH). */
  voltCd: number;
  /** Cooldown of the E slot ability (GRAVITY or MEND). */
  gravityCd: number;
  disruptedFor: number;
  /** Remaining SHROUD time. */
  cloakFor: number;
}

export interface PlayerStats {
  kills: number; deaths: number; assists: number;
  damage: number; shots: number; hits: number;
  voltUsed: number; gravityUsed: number; stormUsed: number; dashUsed: number; mendUsed: number; mineUsed: number; shroudUsed: number;
  score: number;
}

export interface Player {
  id: number;
  name: string;
  team: number;
  /** Who currently drives this slot. A disconnected human's slot becomes 'bot'. */
  controller: ControllerKind;
  /** True if the slot was filled by a bot originally (not a human replacement). */
  isBotSlot: boolean;
  /** For human slots: name of the human (kept while a bot substitutes). */
  humanName?: string;
  connected: boolean;
  personality: Personality;
  difficulty: Difficulty;
  /** Active loadout (applied at spawn). */
  loadout: Loadout;
  /** Loadout to use from the next spawn on. */
  nextLoadout: Loadout;
  /** Ready during the loadout phase. */
  ready: boolean;
  /** Arsenal Run ladder stage (0 in other modes). */
  arsenal: number;
  /** Visual-only cosmetics code (see shared/cosmetics). */
  cosmetic: number;

  pos: Vec3;
  vel: Vec3;
  /** External velocity from gravity pulls; decays over time. */
  ext: Vec3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  sprinting: boolean;
  aiming: boolean;
  crouching: boolean;
  /** 0 standing .. 1 fully crouched (eases over PLAYER.crouchTime). */
  crouchT: number;

  health: number;
  alive: boolean;
  respawnTimer: number;
  spawnProtect: number;
  lastDamageTime: number;
  lastAttacker: number;
  recentAttackers: Map<number, number>; // attacker id -> time, for assists

  /** Active weapon (always one of `weapons`). */
  weapon: WeaponState;
  /** Per-slot weapon state: [primary, secondary]. */
  weapons: [WeaponState, WeaponState];
  /** Active slot (0 primary, 1 secondary). */
  slot: number;
  powers: PowerState;
  stats: PlayerStats;
  input: InputCmd;
  prevInput: InputCmd;
  lastProcessedSeq: number;
}

export type ProjectileKind = 'volt' | 'gravity' | 'storm' | 'mine';

export interface Projectile {
  id: number;
  kind: ProjectileKind;
  owner: number;
  team: number;
  pos: Vec3;
  vel: Vec3;
  life: number;
}

export interface Field {
  id: number;
  kind: 'gravity' | 'storm' | 'mine';
  owner: number;
  team: number;
  pos: Vec3;
  radius: number;
  life: number;
  maxLife: number;
  chainTimer: number;
}

export type GameEvent =
  | { t: 'shot'; id: number; from: Vec3; to: Vec3; hit: number }
  | { t: 'hit'; attacker: number; target: number; dmg: number; head: boolean; src: string }
  | { t: 'kill'; killer: number; victim: number; src: string; assist: number }
  | { t: 'cast'; id: number; kind: ProjectileKind; pos: Vec3 }
  | { t: 'ability'; id: number; kind: 'dash' | 'mend' | 'shroud'; pos: Vec3 }
  | { t: 'burst'; kind: 'volt' | 'gravity' | 'storm' | 'mine'; pos: Vec3; owner: number }
  | { t: 'chain'; owner: number; pts: Vec3[] }
  | { t: 'disrupt'; target: number }
  | { t: 'reload'; id: number }
  | { t: 'swap'; id: number; slot: number }
  | { t: 'spawn'; id: number }
  | { t: 'ammo'; id: number }
  | { t: 'sound'; kind: 'gunshot' | 'explosion' | 'footstep'; pos: Vec3; src: number; team: number }
  | { t: 'takeover'; id: number; by: ControllerKind }
  | { t: 'match'; phase: MatchPhase }
  | { t: 'arsenal'; id: number; level: number };

export type MatchPhase = 'loadout' | 'warmup' | 'live' | 'ended';
