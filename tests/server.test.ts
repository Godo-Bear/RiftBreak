// Part 9/13/16: server-authoritative sessions, bot fill, disconnect substitution, reconnect without duplicates.
import { describe, expect, it } from 'vitest';
import { Hub, type Conn } from '../src/server/hub';
import { PROTOCOL_VERSION, type ServerMsg } from '../src/shared/net/protocol';

const DT = 1 / 30;

function client(hub: Hub, name: string, token?: string) {
  const inbox: ServerMsg[] = [];
  const c = hub.connect((m) => inbox.push(m));
  hub.message(c, { t: 'hello', name, v: PROTOCOL_VERSION, token });
  return { c, inbox, last: <T extends ServerMsg['t']>(t: T) => [...inbox].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined };
}
const run = (hub: Hub, seconds: number) => { for (let i = 0; i < Math.round(seconds / DT); i++) hub.tick(DT); };

describe('server hub', () => {
  it('rejects clients that skip the handshake or use the wrong protocol version', () => {
    const hub = new Hub({ fillDelay: 1 });
    const inbox: ServerMsg[] = [];
    const c = hub.connect((m) => inbox.push(m));
    hub.message(c, { t: 'queue', teamSize: 2 });
    hub.message(c, { t: 'hello', name: 'x', v: PROTOCOL_VERSION + 1 });
    expect(inbox.filter((m) => m.t === 'error')).toHaveLength(2);
    expect(hub.matchmaker.isQueued(c.id)).toBe(false);
  });

  it('quick match: 1 human waits, then 3 bots fill; bots run only on the server', () => {
    const hub = new Hub({ fillDelay: 2 });
    const a = client(hub, 'Alpha');
    hub.message(a.c, { t: 'queue', teamSize: 2 });
    run(hub, 1);
    expect(hub.sessions.size).toBe(0);
    run(hub, 1.5);
    expect(hub.sessions.size).toBe(1);
    const s = [...hub.sessions.values()][0];
    expect(s.game.players).toHaveLength(4);
    expect(s.game.players.filter((p) => p.isBotSlot)).toHaveLength(3);
    const start = a.last('matchStart')!;
    expect(start.info.you).toBeGreaterThanOrEqual(0);
    expect(start.info.roster.filter((r) => r.botSlot)).toHaveLength(3);
    run(hub, 5);
    expect(a.inbox.some((m) => m.t === 'snap')).toBe(true);
    expect(s.bots.brains.size).toBe(3);
  });

  it('disconnect -> bot takes the same slot; reconnect -> human gets it back; never duplicates', () => {
    const hub = new Hub({ fillDelay: 0.5 });
    const a = client(hub, 'Alpha'), b = client(hub, 'Bravo');
    hub.message(a.c, { t: 'queue', teamSize: 2 });
    hub.message(b.c, { t: 'queue', teamSize: 2 });
    run(hub, 1);
    const s = [...hub.sessions.values()][0];
    const token = (a.inbox.find((m) => m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }>).token;
    const pid = s.clients.get(a.c.id)!;
    run(hub, 4);
    expect(s.bots.brains.size).toBe(2);

    hub.close(a.c);
    run(hub, 0.2);
    expect(s.game.players).toHaveLength(4);
    expect(s.game.get(pid)!.controller).toBe('bot');
    expect(s.bots.brains.size).toBe(3); // substitute drives the slot
    run(hub, 3);

    // reconnect twice (e.g. two tabs with the same token): only one human controls the slot
    const a2 = client(hub, 'Alpha', token);
    const a3 = client(hub, 'Alpha', token);
    expect(a2.last('matchStart')?.reconnect).toBe(true);
    expect(a3.last('matchStart')?.info.you).toBe(pid);
    expect(s.game.players).toHaveLength(4);
    expect(s.game.get(pid)!.controller).toBe('human');
    expect(s.bots.brains.size).toBe(2);
    expect([...s.clients.values()].filter((id) => id === pid)).toHaveLength(1);
    run(hub, 1);
    expect(s.bots.brains.size).toBe(2);
  });

  it('server ignores input for slots a bot currently drives, and malformed input', () => {
    const hub = new Hub({ fillDelay: 0 });
    const a = client(hub, 'Alpha');
    hub.message(a.c, { t: 'queue', teamSize: 1 });
    run(hub, 4); // warmup over
    const s = [...hub.sessions.values()][0];
    const me = s.game.get(s.clients.get(a.c.id)!)!;
    hub.message(a.c, { t: 'input', cmds: [{ seq: 1, moveX: 'x', moveZ: 99, yaw: NaN, fire: 'yes' }] as never });
    run(hub, 0.1);
    expect(Number.isFinite(me.pos.x) && Number.isFinite(me.yaw)).toBe(true);
    expect(me.stats.shots).toBe(0);
  });

  it('private lobby: bot-only match with the host spectating', () => {
    const hub = new Hub({ fillDelay: 30 });
    const h = client(hub, 'Host');
    hub.message(h.c, { t: 'createLobby', teamSize: 2, botDifficulty: 'elite' });
    const code = h.last('lobby')!.lobby!.code;
    const f = client(hub, 'Friend');
    hub.message(f.c, { t: 'joinLobby', code });
    hub.message(f.c, { t: 'lobbyRole', role: 'spectator' });
    hub.message(h.c, { t: 'lobbyRole', role: 'spectator' });
    hub.message(f.c, { t: 'startLobby' });
    expect(f.last('error')?.msg).toMatch(/host/i);
    hub.message(h.c, { t: 'startLobby' });
    const s = [...hub.sessions.values()][0];
    expect(s.game.players.every((p) => p.controller === 'bot' && p.difficulty === 'elite')).toBe(true);
    expect(h.last('matchStart')!.info.you).toBe(-1);
    expect(f.last('matchStart')!.info.private).toBe(true);
    run(hub, 6);
    expect(s.game.players.reduce((a, p) => a + p.stats.shots, 0)).toBeGreaterThanOrEqual(0);
    expect(s.bots.brains.size).toBe(4);
  });

  it('closes an abandoned public match and frees it', () => {
    const hub = new Hub({ fillDelay: 0 });
    const a: { c: Conn } = client(hub, 'Alpha');
    hub.message(a.c, { t: 'queue', teamSize: 1 });
    run(hub, 1);
    expect(hub.sessions.size).toBe(1);
    hub.close(a.c);
    run(hub, 32);
    expect(hub.sessions.size).toBe(0);
  });
});
