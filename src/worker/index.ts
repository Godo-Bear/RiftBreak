// Cloudflare deployment of RIFTBREAK.
//  - Static client (vite build output in dist/) is served by Workers Static Assets.
//  - /ws and /health are routed to one Durable Object, which runs the same transport-independent
//    Hub (matchmaking, lobbies, authoritative match sessions and bots) as the Node server.
import { DurableObject } from 'cloudflare:workers';
import { Accounts, LIMITS, type KV } from '../server/accounts';
import { Hub } from '../server/hub';
import { TICK_DT } from '../shared/config';
import type { ServerMsg } from '../shared/net/protocol';

export interface Env {
  ASSETS: Fetcher;
  GAME: DurableObjectNamespace<GameServer>;
  FILL_DELAY?: string;
  BOT_DIFFICULTY?: string;
}

const MAX_MSG_BYTES = 64 * 1024;
const DIFFS = ['easy', 'normal', 'hard', 'elite'] as const;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith('/api/')) {
      // accounts live in their own Durable Object instance (separate storage and load from matches)
      return env.GAME.get(env.GAME.idFromName('accounts')).fetch(req);
    }
    if (pathname === '/ws' || pathname === '/health') {
      if (pathname === '/ws' && req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected a WebSocket upgrade', { status: 426 });
      }
      // a single game server instance: every player must share one matchmaker
      return env.GAME.get(env.GAME.idFromName('global')).fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

/**
 * Authoritative game server. Uses standard (non-hibernating) WebSockets because the
 * simulation must tick at 30 Hz while anyone is connected; the loop stops when idle.
 */
export class GameServer extends DurableObject<Env> {
  private hub: Hub;
  private accounts: Accounts;
  private loop: ReturnType<typeof setInterval> | null = null;
  private last = 0;
  private acc = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const diff = DIFFS.find((d) => d === env.BOT_DIFFICULTY) ?? 'normal';
    this.hub = new Hub({ fillDelay: Number(env.FILL_DELAY ?? 12) || 12, botDifficulty: diff });
    const store = ctx.storage;
    const kv: KV = {
      get: async (k) => (await store.get<string>(k)) ?? null,
      put: (k, v) => store.put(k, v),
      delete: async (k) => { await store.delete(k); },
    };
    this.accounts = new Accounts(kv);
  }

  async fetch(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith('/api/')) {
      const body = req.method === 'GET' ? '' : await req.text();
      const r = body.length > LIMITS.bodyBytes ? { status: 413, body: { error: 'Request too large' } }
        : await this.accounts.handle({ method: req.method, path: pathname, auth: req.headers.get('Authorization'), body, ip: req.headers.get('CF-Connecting-IP') ?? '' });
      return Response.json(r.body, { status: r.status, headers: { 'cache-control': 'no-store' } });
    }
    if (pathname === '/health') {
      return Response.json({ ok: true, sessions: this.hub.sessions.size, clients: this.hub.conns.size, runtime: 'cloudflare' });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const conn = this.hub.connect((m: ServerMsg) => {
      try { server.send(JSON.stringify(m)); } catch { /* socket already closed */ }
    });
    let closed = false;
    const close = () => { if (!closed) { closed = true; this.hub.close(conn); } };
    server.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string' || ev.data.length > MAX_MSG_BYTES) return;
      let msg: unknown;
      try { msg = JSON.parse(ev.data); } catch { return; }
      this.hub.message(conn, msg);
    });
    server.addEventListener('close', close);
    server.addEventListener('error', close);
    this.startLoop();
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Fixed-rate loop with bounded catch-up, identical to the Node server's. */
  private startLoop() {
    if (this.loop) return;
    this.last = Date.now();
    this.acc = 0;
    this.loop = setInterval(() => {
      const now = Date.now();
      this.acc += (now - this.last) / 1000;
      this.last = now;
      let n = 0;
      while (this.acc >= TICK_DT && n < 5) { this.hub.tick(TICK_DT); this.acc -= TICK_DT; n++; }
      if (n === 5) this.acc = 0;
      // idle: nobody connected and no match left running -> stop ticking (lets the object sleep)
      if (this.hub.conns.size === 0 && this.hub.sessions.size === 0 && this.loop) {
        clearInterval(this.loop);
        this.loop = null;
      }
    }, (1000 * TICK_DT) / 2);
  }
}
