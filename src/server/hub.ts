import { Lobby, lobbyCode } from '../shared/match/lobby';
import { isModeId } from '../shared/modes';
import { Matchmaker, type MatchPlan, type MatchmakerOptions } from '../shared/match/matchmaker';
import { isMapId, MAPS, type MapId } from '../shared/map/index';
import { NavGrid } from '../shared/nav/navgrid';
import { PROTOCOL_VERSION, sanitizeInput, type ClientMsg, type ServerMsg } from '../shared/net/protocol';
import type { InputCmd } from '../shared/sim/types';
import { World } from '../shared/world/world';
import { MatchSession } from './session';

export interface Conn {
  id: string;
  name: string;
  token: string;
  send(msg: ServerMsg): void;
  lobby?: string;
  session?: MatchSession;
  greeted: boolean;
}

const DIFFS = ['easy', 'normal', 'hard', 'elite'] as const;

/**
 * Transport-independent server core: connections, matchmaking, private lobbies
 * and match sessions. main.ts wires it to WebSockets; tests drive it directly.
 */
export class Hub {
  readonly conns = new Map<string, Conn>();
  readonly matchmaker: Matchmaker;
  readonly lobbies = new Map<string, Lobby>();
  readonly sessions = new Map<string, MatchSession>();
  /** Navigation grids per map, built on first use and shared by every session on that map. */
  private readonly navs = new Map<MapId, NavGrid>();
  private seq = 0;
  private statusTimer = 0;
  time = 0;

  constructor(opts?: Partial<MatchmakerOptions>) {
    this.matchmaker = new Matchmaker({ fillDelay: 12, botDifficulty: 'normal', ...opts });
  }

  navFor(map: MapId): NavGrid {
    let n = this.navs.get(map);
    if (!n) { n = new NavGrid(new World(MAPS[map])); this.navs.set(map, n); }
    return n;
  }

  connect(send: (m: ServerMsg) => void): Conn {
    const c: Conn = { id: `c${++this.seq}`, name: 'Player', token: randomToken(), send, greeted: false };
    this.conns.set(c.id, c);
    return c;
  }

  close(c: Conn) {
    this.matchmaker.cancel(c.id);
    if (c.lobby) this.leaveLobby(c);
    c.session?.disconnect(c.id);
    this.conns.delete(c.id);
  }

  message(c: Conn, raw: unknown) {
    const m = raw as ClientMsg;
    if (!m || typeof m !== 'object' || typeof (m as { t?: unknown }).t !== 'string') return;
    if (!c.greeted && m.t !== 'hello') return c.send({ t: 'error', msg: 'Say hello first' });
    switch (m.t) {
      case 'hello': {
        if (m.v !== PROTOCOL_VERSION) return c.send({ t: 'error', msg: 'Client version mismatch - please refresh' });
        c.name = cleanName(m.name);
        c.greeted = true;
        // reconnect into a running match if the token belongs to one
        if (typeof m.token === 'string') {
          for (const s of this.sessions.values()) {
            if (s.tokens.has(m.token) && s.reconnect({ id: c.id, send: c.send }, m.token)) {
              c.token = m.token; c.session = s;
              c.send({ t: 'welcome', clientId: c.id, token: c.token });
              return;
            }
          }
        }
        c.send({ t: 'welcome', clientId: c.id, token: c.token });
        return;
      }
      case 'queue':
        if (c.session || c.lobby) return c.send({ t: 'error', msg: 'Already busy' });
        this.matchmaker.enqueue(c.id, c.name, Number(m.teamSize) || 2, this.time, isModeId(m.mode) ? m.mode : 'clash');
        c.send({ t: 'queueStatus', status: this.matchmaker.status(c.id, this.time) });
        return;
      case 'cancelQueue':
        this.matchmaker.cancel(c.id);
        c.send({ t: 'queueStatus', status: null });
        return;
      case 'createLobby': {
        if (c.session) return;
        this.matchmaker.cancel(c.id);
        if (c.lobby) this.leaveLobby(c);
        let code = lobbyCode(Math.random);
        while (this.lobbies.has(code)) code = lobbyCode(Math.random);
        const diff = DIFFS.includes(m.botDifficulty) ? m.botDifficulty : 'normal';
        const l = new Lobby(code, c.id, c.name, Number(m.teamSize) || 2, diff);
        this.lobbies.set(code, l);
        c.lobby = code;
        this.broadcastLobby(l);
        return;
      }
      case 'joinLobby': {
        const l = this.lobbies.get(String(m.code).toUpperCase());
        if (!l) return c.send({ t: 'error', msg: 'Lobby not found' });
        this.matchmaker.cancel(c.id);
        if (c.lobby) this.leaveLobby(c);
        l.join(c.id, c.name);
        c.lobby = l.state.code;
        this.broadcastLobby(l);
        return;
      }
      case 'lobbyConfig': case 'lobbyRole': case 'startLobby': {
        const l = c.lobby ? this.lobbies.get(c.lobby) : undefined;
        if (!l) return c.send({ t: 'error', msg: 'Not in a lobby' });
        let err: string | null = null;
        if (m.t === 'lobbyConfig') err = l.configure(c.id, { teamSize: m.teamSize, botDifficulty: DIFFS.includes(m.botDifficulty as never) ? m.botDifficulty : undefined, fillBots: m.fillBots, mode: isModeId(m.mode) ? m.mode : undefined, map: isMapId(m.map) || m.map === 'random' ? m.map : undefined });
        else if (m.t === 'lobbyRole') err = l.setRole(c.id, m.role === 0 || m.role === 1 ? m.role : 'spectator');
        else {
          const plan = l.start(c.id);
          if (typeof plan === 'string') err = plan;
          else {
            this.lobbies.delete(l.state.code);
            for (const mem of l.state.members) { const cc = this.conns.get(mem.clientId); if (cc) cc.lobby = undefined; }
            this.startMatch(plan);
            return;
          }
        }
        if (err) c.send({ t: 'error', msg: err });
        this.broadcastLobby(l);
        return;
      }
      case 'leaveLobby':
        this.leaveLobby(c);
        c.send({ t: 'lobby', lobby: null });
        return;
      case 'input': {
        if (!c.session || !Array.isArray(m.cmds)) return;
        const cmds = m.cmds.slice(0, 8).map(sanitizeInput).filter((x): x is InputCmd => !!x);
        c.session.input(c.id, cmds);
        return;
      }
      case 'loadout':
        c.session?.setLoadout(c.id, m.code, m.cos);
        return;
      case 'ready':
        c.session?.setReady(c.id, m.ready !== false);
        return;
      case 'leaveMatch':
        // leaving mid-match hands the slot to a bot so the team is not left short
        c.session?.disconnect(c.id);
        c.session = undefined;
        return;
      case 'ping':
        c.send({ t: 'pong', c: m.c, s: this.time });
        return;
    }
  }

  private leaveLobby(c: Conn) {
    const l = c.lobby ? this.lobbies.get(c.lobby) : undefined;
    c.lobby = undefined;
    if (!l) return;
    l.leave(c.id);
    if (l.empty) this.lobbies.delete(l.state.code);
    else this.broadcastLobby(l);
  }

  private broadcastLobby(l: Lobby) {
    for (const m of l.state.members) this.conns.get(m.clientId)?.send({ t: 'lobby', lobby: l.state });
  }

  startMatch(plan: MatchPlan): MatchSession {
    const id = `m${++this.seq}`;
    const s = new MatchSession(id, plan, (this.seq * 7919) % 100000 + 1, this.navFor(plan.map), (cid) => this.conns.get(cid)?.token ?? cid);
    this.sessions.set(id, s);
    for (const cid of s.clients.keys()) {
      const c = this.conns.get(cid);
      if (!c) { s.disconnect(cid); continue; }
      c.session = s;
      c.send({ t: 'queueStatus', status: null });
      s.attach({ id: c.id, send: c.send });
    }
    return s;
  }

  /** Advance everything by one simulation tick. */
  tick(dt: number) {
    this.time += dt;
    for (const plan of this.matchmaker.tick(this.time)) this.startMatch(plan);
    for (const [id, s] of this.sessions) {
      s.step(this.time);
      if (s.closed) {
        for (const cid of s.clients.keys()) { const c = this.conns.get(cid); if (c && c.session === s) c.session = undefined; }
        this.sessions.delete(id);
      }
    }
    this.statusTimer -= dt;
    if (this.statusTimer <= 0) {
      this.statusTimer = 0.5;
      for (const c of this.conns.values()) {
        if (this.matchmaker.isQueued(c.id)) c.send({ t: 'queueStatus', status: this.matchmaker.status(c.id, this.time) });
      }
    }
  }
}

function cleanName(n: unknown): string {
  const s = String(n ?? '').replace(/[^\w\- .]/g, '').trim().slice(0, 16);
  return s || 'Player';
}

/** 96-bit random hex token (Web Crypto: works in Node 20+ and Cloudflare Workers). */
function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
