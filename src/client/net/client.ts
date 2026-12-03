import { PROTOCOL_VERSION, type ClientMsg, type ServerMsg } from '../../shared/net/protocol';

type Handler = (m: ServerMsg) => void;

/** Resolve the game server URL: ?server=host:port, same origin when served by the server, else :8787. */
export function serverUrl(): string {
  const q = new URLSearchParams(location.search).get('server');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  if (q) return q.startsWith('ws') ? q : `${proto}://${q}/ws`;
  if (location.port === '5173' || location.port === '4173') return `${proto}://${location.hostname}:8787/ws`;
  return `${proto}://${location.host}/ws`;
}

/** Thin WebSocket wrapper with reconnect-token persistence. */
export class NetClient {
  private ws: WebSocket | null = null;
  private handlers = new Set<Handler>();
  clientId = '';
  connected = false;
  onClose: (() => void) | null = null;

  connect(name: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(serverUrl());
      this.ws = ws;
      const timer = setTimeout(() => { if (!settled) { settled = true; ws.close(); reject(new Error('Server not reachable')); } }, 5000);
      ws.onopen = () => this.send({ t: 'hello', name, token: localStorage.getItem('rb_token') ?? undefined, v: PROTOCOL_VERSION });
      ws.onmessage = (ev) => {
        let m: ServerMsg;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === 'welcome') {
          this.clientId = m.clientId; this.connected = true;
          localStorage.setItem('rb_token', m.token);
          if (!settled) { settled = true; clearTimeout(timer); resolve(); }
        }
        if (m.t === 'error' && !settled) { settled = true; clearTimeout(timer); reject(new Error(m.msg)); }
        for (const h of this.handlers) h(m);
      };
      ws.onclose = () => {
        this.connected = false;
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Server not reachable')); }
        this.onClose?.();
      };
    });
  }

  on(h: Handler): () => void { this.handlers.add(h); return () => this.handlers.delete(h); }
  send(m: ClientMsg) { if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  close() { this.ws?.close(); this.ws = null; }
  /** Forget the reconnect token (e.g. after a match ends normally). */
  clearToken() { localStorage.removeItem('rb_token'); }
}
