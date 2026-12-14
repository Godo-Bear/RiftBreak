import type { LobbyRole, LobbyState } from '../match/lobby';
import { encodeLoadout } from '../loadout';
import type { QueueStatus } from '../match/matchmaker';
import type { Game } from '../sim/game';
import type { TeamClashConfig } from '../sim/teamclash';
import type { Difficulty, Field, GameEvent, InputCmd, MatchPhase, Personality, Player, Projectile } from '../sim/types';

export const PROTOCOL_VERSION = 2;

// ---------------------------------------------------------------- client -> server
export type ClientMsg =
  | { t: 'hello'; name: string; token?: string; v: number }
  | { t: 'queue'; teamSize: number; mode?: string }
  | { t: 'cancelQueue' }
  | { t: 'createLobby'; teamSize: number; botDifficulty: Difficulty }
  | { t: 'joinLobby'; code: string }
  | { t: 'lobbyConfig'; teamSize?: number; botDifficulty?: Difficulty; fillBots?: boolean; mode?: string; map?: string }
  | { t: 'lobbyRole'; role: LobbyRole }
  | { t: 'startLobby' }
  | { t: 'leaveLobby' }
  | { t: 'input'; cmds: InputCmd[] }
  | { t: 'leaveMatch' }
  /** Loadout code (see shared/loadout encodeLoadout). */
  | { t: 'loadout'; code: number; cos?: number }
  | { t: 'ready'; ready: boolean }
  | { t: 'ping'; c: number };

// ---------------------------------------------------------------- server -> client
export interface RosterEntry {
  id: number; name: string; team: number;
  /** Slot was created for a bot (not a human who disconnected). */
  botSlot: boolean;
  personality: Personality; difficulty: Difficulty;
}

export interface MatchInfo {
  matchId: string;
  mapId: string;
  cfg: TeamClashConfig;
  roster: RosterEntry[];
  /** Your player id, or -1 when spectating. */
  you: number;
  private: boolean;
  botDifficulty: Difficulty;
  seed: number;
}

export type ServerMsg =
  | { t: 'welcome'; clientId: string; token: string }
  | { t: 'queueStatus'; status: QueueStatus | null }
  | { t: 'lobby'; lobby: LobbyState | null }
  | { t: 'matchStart'; info: MatchInfo; reconnect: boolean }
  | { t: 'snap'; s: Snapshot }
  | { t: 'matchEnd'; result: MatchResult }
  | { t: 'error'; msg: string }
  | { t: 'pong'; c: number; s: number };

// ---------------------------------------------------------------- snapshots
/**
 * Player tuple: id, x, y, z, yaw, pitch, health, flags, ammo, reserve, voltCd, gravityCd,
 * disruptedFor, reloadTimer, velX, velY, velZ, extX, extZ, respawnTimer, lastSeq,
 * loadout (active, encoded), nextLoadout (encoded), slot (0 primary / 1 secondary), cosmetic, arsenal stage
 */
export type PlayerTuple = number[];

export const PF = {
  alive: 1, grounded: 2, sprinting: 4, aiming: 8, botControlled: 16, connected: 32, spawnProtect: 64, firing: 128, ready: 256, cloaked: 512, crouching: 1024,
} as const;

export interface Snapshot {
  tick: number;
  time: number;
  phase: MatchPhase;
  timeLeft: number;
  warmupLeft: number;
  loadoutLeft: number;
  scores: [number, number];
  players: PlayerTuple[];
  /** id, kind(0 volt,1 gravity,2 storm,3 mine), team, x, y, z, vx, vy, vz */
  projectiles: number[][];
  /** id, kind(0 gravity,1 storm,2 mine), team, x, y, z, radius, life, maxLife */
  fields: number[][];
  events: GameEvent[];
  /** Ammo station cooldowns (seconds). */
  stations: number[];
  /** Scoreboard stats, sent periodically: id, kills, deaths, assists, score, damage */
  stats?: number[][];
}

export interface MatchResult {
  winner: number | null;
  reason: string | null;
  scores: [number, number];
  players: { id: number; name: string; team: number; bot: boolean; kills: number; deaths: number; assists: number; score: number; damage: number; accuracy: number }[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function encodePlayer(p: Player): PlayerTuple {
  let f = 0;
  if (p.alive) f |= PF.alive;
  if (p.grounded) f |= PF.grounded;
  if (p.sprinting) f |= PF.sprinting;
  if (p.aiming) f |= PF.aiming;
  if (p.crouching) f |= PF.crouching;
  if (p.controller === 'bot') f |= PF.botControlled;
  if (p.connected) f |= PF.connected;
  if (p.spawnProtect > 0) f |= PF.spawnProtect;
  if (p.input.fire) f |= PF.firing;
  if (p.ready) f |= PF.ready;
  if (p.powers.cloakFor > 0) f |= PF.cloaked;
  return [
    p.id, r2(p.pos.x), r2(p.pos.y), r2(p.pos.z), r3(p.yaw), r3(p.pitch), Math.ceil(p.health), f,
    p.weapon.ammo, p.weapon.reserve, r2(p.powers.voltCd), r2(p.powers.gravityCd), r2(p.powers.disruptedFor),
    r2(p.weapon.reloadTimer), r2(p.vel.x), r2(p.vel.y), r2(p.vel.z), r2(p.ext.x), r2(p.ext.z), r2(p.respawnTimer),
    p.lastProcessedSeq, encodeLoadout(p.loadout), encodeLoadout(p.nextLoadout), p.slot, p.cosmetic, p.arsenal,
  ];
}

const PK = { volt: 0, gravity: 1, storm: 2, mine: 3 } as const;
export const PROJ_KINDS = ['volt', 'gravity', 'storm', 'mine'] as const;
export const FIELD_KINDS = ['gravity', 'storm', 'mine'] as const;

export function encodeProjectile(p: Projectile): number[] {
  return [p.id, PK[p.kind], p.team, r2(p.pos.x), r2(p.pos.y), r2(p.pos.z), r2(p.vel.x), r2(p.vel.y), r2(p.vel.z)];
}
export function encodeField(f: Field): number[] {
  return [f.id, FIELD_KINDS.indexOf(f.kind), f.team, r2(f.pos.x), r2(f.pos.y), r2(f.pos.z), f.radius, r2(f.life), f.maxLife];
}

export function snapshot(game: Game, events: GameEvent[], withStats: boolean): Snapshot {
  const m = game.mode;
  return {
    tick: game.tick, time: r3(game.time), phase: m.phase, timeLeft: r2(m.timeLeft), warmupLeft: r2(Math.max(0, m.warmupLeft)), loadoutLeft: r2(Math.max(0, m.loadoutLeft)),
    scores: [m.scores[0], m.scores[1]],
    players: game.players.map(encodePlayer),
    projectiles: game.projectiles.map(encodeProjectile),
    fields: game.fields.map(encodeField),
    events: events.filter((e) => e.t !== 'sound').map(roundEvent),
    stations: game.stationCd.map((c) => Math.max(0, r2(c))),
    stats: withStats ? statsOf(game) : undefined,
  };
}

export function statsOf(game: Game): number[][] {
  return game.players.map((p) => [p.id, p.stats.kills, p.stats.deaths, p.stats.assists, p.stats.score, Math.round(p.stats.damage)]);
}

function roundEvent(e: GameEvent): GameEvent {
  if (e.t === 'shot') return { ...e, from: rv(e.from), to: rv(e.to) };
  if (e.t === 'burst' || e.t === 'cast') return { ...e, pos: rv(e.pos) };
  if (e.t === 'chain') return { ...e, pts: e.pts.map(rv) };
  return e;
}
const rv = (v: { x: number; y: number; z: number }) => ({ x: r2(v.x), y: r2(v.y), z: r2(v.z) });

export function matchResult(game: Game): MatchResult {
  return {
    winner: game.mode.winner, reason: game.mode.endReason, scores: [game.mode.scores[0], game.mode.scores[1]],
    players: game.players.map((p) => ({
      id: p.id, name: p.name, team: p.team, bot: p.isBotSlot, kills: p.stats.kills, deaths: p.stats.deaths,
      assists: p.stats.assists, score: p.stats.score, damage: Math.round(p.stats.damage),
      accuracy: p.stats.shots ? Math.round((p.stats.hits / p.stats.shots) * 100) : 0,
    })),
  };
}

export function rosterOf(game: Game): RosterEntry[] {
  return game.players.map((p) => ({ id: p.id, name: p.name, team: p.team, botSlot: p.isBotSlot, personality: p.personality, difficulty: p.difficulty }));
}

/** Validate and clamp an untrusted input command from a client. */
export function sanitizeInput(c: unknown): InputCmd | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
  const bool = (v: unknown) => v === true;
  return {
    seq: Math.floor(num(o.seq, 0, 2 ** 31)),
    moveX: num(o.moveX, -1, 1), moveZ: num(o.moveZ, -1, 1),
    yaw: num(o.yaw, -100, 100), pitch: num(o.pitch, -1.5, 1.5),
    jump: bool(o.jump), crouch: bool(o.crouch), sprint: bool(o.sprint), aim: bool(o.aim), fire: bool(o.fire), reload: bool(o.reload),
    volt: bool(o.volt), gravity: bool(o.gravity), fuse: bool(o.fuse), slot: o.slot === 1 ? 1 : 0,
    viewTick: typeof o.viewTick === 'number' && Number.isFinite(o.viewTick) ? Math.floor(o.viewTick) : undefined,
  };
}
