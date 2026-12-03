import { BotManager } from '../shared/ai/botManager';
import { mapById } from '../shared/map/index';
import type { MatchPlan } from '../shared/match/matchmaker';
import type { NavGrid } from '../shared/nav/navgrid';
import { matchResult, rosterOf, snapshot, statsOf, type MatchInfo, type ServerMsg } from '../shared/net/protocol';
import { Game } from '../shared/sim/game';
import { decodeLoadout } from '../shared/loadout';
import { teamClashConfig } from '../shared/sim/teamclash';
import type { GameEvent, InputCmd } from '../shared/sim/types';

export interface SessionClient { id: string; send(msg: ServerMsg): void }

const MAX_QUEUED_INPUTS = 6;
const SNAP_EVERY = 2; // ticks (15 Hz at a 30 Hz simulation)

/**
 * One running match on the authoritative server. The server alone runs the
 * simulation and the bots, so clients can never create bots or decide damage.
 */
export class MatchSession {
  readonly game: Game;
  readonly bots: BotManager;
  /** clientId -> player id (-1 = spectator) */
  readonly clients = new Map<string, number>();
  private conns = new Map<string, SessionClient>();
  /** reconnect token -> player id for human slots */
  readonly tokens = new Map<string, number>();
  private inputQ = new Map<number, InputCmd[]>();
  private pendingEvents: GameEvent[] = [];
  endedAt = -1;
  closed = false;
  readonly info: Omit<MatchInfo, 'you'>;
  private emptySince = -1;

  constructor(readonly id: string, plan: MatchPlan, seed: number, nav: NavGrid, tokenOf: (clientId: string) => string) {
    const cfg = teamClashConfig(plan.teamSize, { mode: plan.mode });
    this.game = new Game(mapById(plan.map), cfg, seed, nav);
    for (const s of plan.slots) {
      const p = this.game.addPlayer({ name: s.name, team: s.team, controller: s.kind, personality: s.personality, difficulty: s.difficulty });
      if (s.kind === 'human' && s.clientId) {
        this.clients.set(s.clientId, p.id);
        this.tokens.set(tokenOf(s.clientId), p.id);
        this.inputQ.set(p.id, []);
      }
    }
    for (const sp of plan.spectators) this.clients.set(sp, -1);
    this.bots = new BotManager(this.game, seed * 13 + 5);
    this.info = { matchId: id, mapId: this.game.map.id, cfg, roster: rosterOf(this.game), private: plan.private, botDifficulty: plan.botDifficulty, seed };
  }

  attach(c: SessionClient, reconnect = false) {
    this.conns.set(c.id, c);
    c.send({ t: 'matchStart', info: { ...this.info, roster: rosterOf(this.game), you: this.clients.get(c.id) ?? -1 }, reconnect });
  }

  input(clientId: string, cmds: InputCmd[]) {
    const pid = this.clients.get(clientId);
    if (pid === undefined || pid < 0) return;
    const p = this.game.get(pid);
    if (!p || p.controller !== 'human') return; // a bot currently drives this slot
    const q = this.inputQ.get(pid)!;
    for (const c of cmds) if (c.seq > (q.length ? q[q.length - 1].seq : p.lastProcessedSeq)) q.push(c);
    while (q.length > MAX_QUEUED_INPUTS) q.shift(); // bound added latency
  }

  /** Loadout choice for the client's own slot (validated by decodeLoadout). */
  setLoadout(clientId: string, code: unknown, cos?: unknown) {
    const pid = this.clients.get(clientId);
    if (pid === undefined || pid < 0) return;
    this.game.setLoadout(pid, decodeLoadout(code));
    if (typeof cos === 'number') this.game.setCosmetic(pid, cos);
  }

  setReady(clientId: string, ready: boolean) {
    const pid = this.clients.get(clientId);
    if (pid === undefined || pid < 0) return;
    this.game.setReady(pid, ready);
  }

  /** A human dropped: a bot takes over the same slot (no new player is created). */
  disconnect(clientId: string) {
    const pid = this.clients.get(clientId);
    this.conns.delete(clientId);
    if (pid === undefined) return;
    if (pid < 0) { this.clients.delete(clientId); return; }
    this.clients.delete(clientId);
    if (this.game.mode.phase !== 'ended') this.game.setController(pid, 'bot', false);
    this.inputQ.set(pid, []);
  }

  /** The same human came back: hand the slot back and retire the substitute bot. */
  reconnect(c: SessionClient, token: string): boolean {
    const pid = this.tokens.get(token);
    if (pid === undefined || this.game.mode.phase === 'ended') return false;
    for (const [cid, id] of this.clients) if (id === pid && cid !== c.id) { this.clients.delete(cid); this.conns.delete(cid); }
    this.clients.set(c.id, pid);
    this.game.setController(pid, 'human', true);
    this.inputQ.set(pid, []);
    this.bots.sync(); // removes the substitute brain immediately
    this.attach(c, true);
    return true;
  }

  get humansConnected(): number {
    let n = 0;
    for (const pid of this.clients.values()) if (pid >= 0) n++;
    return n;
  }

  step(now: number) {
    if (this.closed) return;
    const g = this.game;
    for (const [pid, q] of this.inputQ) {
      const p = g.get(pid);
      if (!p || p.controller !== 'human') continue;
      const next = q.shift();
      if (next) { g.setInput(pid, next); p.lastProcessedSeq = next.seq; }
    }
    this.bots.update();
    g.step();
    this.pendingEvents.push(...g.events);
    if (g.tick % SNAP_EVERY === 0) {
      const msg: ServerMsg = { t: 'snap', s: snapshot(g, this.pendingEvents, g.tick % 30 === 0) };
      this.pendingEvents = [];
      for (const c of this.conns.values()) c.send(msg);
    }
    if (g.mode.phase === 'ended' && this.endedAt < 0) {
      this.endedAt = now;
      const res: ServerMsg = { t: 'matchEnd', result: matchResult(g) };
      const stats: ServerMsg = { t: 'snap', s: { ...snapshot(g, [], true), stats: statsOf(g) } };
      for (const c of this.conns.values()) { c.send(stats); c.send(res); }
    }
    // free resources: closed shortly after ending, or when every human left a public match
    if (this.endedAt >= 0 && now - this.endedAt > 15) this.closed = true;
    if (!this.info.private || this.humansConnected === 0) {
      if (this.conns.size === 0) { if (this.emptySince < 0) this.emptySince = now; if (now - this.emptySince > 30) this.closed = true; }
      else this.emptySince = -1;
    }
  }

  detach(clientId: string) { this.conns.delete(clientId); }
}
