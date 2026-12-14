import type { MatchInfo, MatchResult, RosterEntry } from '../shared/net/protocol';
import type { GameEvent, InputCmd, MatchPhase } from '../shared/sim/types';
import { v3, type Vec3 } from '../shared/math';
import { DEFAULT_LOADOUT, type Loadout } from '../shared/loadout';

/** Everything the renderer / HUD needs to draw one player. */
export interface ViewPlayer {
  id: number; name: string; team: number;
  botSlot: boolean; botControlled: boolean; connected: boolean;
  personality: string; difficulty: string;
  pos: Vec3; vel: Vec3; yaw: number; pitch: number;
  health: number; alive: boolean; grounded: boolean; sprinting: boolean; aiming: boolean; firing: boolean; spawnProtect: boolean;
  /** Crouch state and its 0..1 visual blend (eye height, pose). */
  crouching: boolean; crouchT: number;
  ammo: number; reserve: number; reloadTimer: number;
  voltCd: number; gravityCd: number; disrupted: number; respawnTimer: number;
  kills: number; deaths: number; assists: number; score: number; damage: number;
  loadout: Loadout; nextLoadout: Loadout; slot: number; ready: boolean; cloaked: boolean;
  /** Visual cosmetics code (shared/cosmetics) and Arsenal Run stage. */
  cosmetic: number; arsenal: number;
}

export interface ViewProjectile { id: number; kind: 'volt' | 'gravity' | 'storm' | 'mine'; team: number; pos: Vec3; vel: Vec3 }
export interface ViewField { id: number; kind: 'gravity' | 'storm' | 'mine'; team: number; pos: Vec3; radius: number; life: number; maxLife: number }

export interface ClientMatchState {
  info: MatchInfo;
  phase: MatchPhase;
  timeLeft: number;
  warmupLeft: number;
  loadoutLeft: number;
  scores: [number, number];
  players: Map<number, ViewPlayer>;
  projectiles: ViewProjectile[];
  fields: ViewField[];
  stations: number[];
  /** Events that happened since the last frame (consumed by effects / HUD). */
  events: GameEvent[];
  result: MatchResult | null;
  ping: number;
}

export function newViewPlayer(r: RosterEntry): ViewPlayer {
  return {
    id: r.id, name: r.name, team: r.team, botSlot: r.botSlot, botControlled: r.botSlot, connected: !r.botSlot,
    personality: r.personality, difficulty: r.difficulty,
    pos: v3(), vel: v3(), yaw: 0, pitch: 0, health: 100, alive: true, grounded: true, sprinting: false, aiming: false, firing: false, spawnProtect: false, crouching: false, crouchT: 0,
    ammo: 30, reserve: 180, reloadTimer: 0, voltCd: 0, gravityCd: 0, disrupted: 0, respawnTimer: 0,
    kills: 0, deaths: 0, assists: 0, score: 0, damage: 0,
    loadout: { ...DEFAULT_LOADOUT }, nextLoadout: { ...DEFAULT_LOADOUT }, slot: 0, ready: false, cloaked: false, cosmetic: 0, arsenal: 0,
  };
}

/** A running match as seen by the client - offline (local authority) or online (server authority). */
export interface MatchDriver {
  readonly state: ClientMatchState;
  readonly localId: number; // -1 when spectating
  /** Advance by real frame time; sample() is called at the fixed tick rate for local input. */
  update(dt: number, sample: () => InputCmd | null): void;
  /** Smoothed render position for a player. */
  renderPos(id: number, out: Vec3): Vec3;
  leave(): void;
  readonly online: boolean;
  /** Choose your loadout (applies now during the loadout phase, otherwise at next respawn). */
  setLoadout(l: Loadout, cosmetic?: number): void;
  setReady(ready: boolean): void;
}
