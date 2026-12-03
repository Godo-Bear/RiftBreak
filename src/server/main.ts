import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { TICK_DT } from '../shared/config';
import type { ServerMsg } from '../shared/net/protocol';
import { Accounts, LIMITS, MemoryKV } from './accounts';
import { Hub } from './hub';

/**
 * RIFTBREAK dedicated server.
 *   npm run server                 - WebSocket game server on :8787
 *   npm start                      - builds the client and serves it on the same port
 * Env: PORT, FILL_DELAY (seconds before bots fill a public match), BOT_DIFFICULTY,
 *      ACCOUNTS_FILE (account store, default data/accounts.json)
 */
const PORT = Number(process.env.PORT ?? 8787);
const serveClient = process.argv.includes('--serve-client');
const DIST = resolve('dist');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.ico': 'image/x-icon' };

const hub = new Hub({
  fillDelay: Number(process.env.FILL_DELAY ?? 12),
  botDifficulty: (['easy', 'normal', 'hard', 'elite'].includes(process.env.BOT_DIFFICULTY ?? '') ? process.env.BOT_DIFFICULTY : 'normal') as 'normal',
});

// ---- accounts: a JSON file written atomically (debounced) after every change
const ACCOUNTS_FILE = resolve(process.env.ACCOUNTS_FILE ?? 'data/accounts.json');
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const kv: MemoryKV = new MemoryKV(existsSync(ACCOUNTS_FILE) ? JSON.parse(readFileSync(ACCOUNTS_FILE, 'utf8')) : {}, () => {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    mkdirSync(dirname(ACCOUNTS_FILE), { recursive: true });
    writeFileSync(ACCOUNTS_FILE + '.tmp', JSON.stringify(kv.data));
    renameSync(ACCOUNTS_FILE + '.tmp', ACCOUNTS_FILE);
  }, 200);
});
const accounts = new Accounts(kv);

const http = createServer((req, res) => {
  if (req.url?.startsWith('/api/')) {
    let body = '', size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size <= LIMITS.bodyBytes) body += c; });
    req.on('end', async () => {
      const r = size > LIMITS.bodyBytes ? { status: 413, body: { error: 'Request too large' } }
        : await accounts.handle({ method: req.method ?? 'GET', path: req.url!.split('?')[0], auth: req.headers.authorization ?? null, body, ip: req.socket.remoteAddress ?? '' });
      res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(r.body));
    });
    return;
  }
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, sessions: hub.sessions.size, clients: hub.conns.size })); return; }
  if (!serveClient) { res.writeHead(404); res.end('RIFTBREAK server - client not served (use --serve-client)'); return; }
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file = normalize(join(DIST, url));
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); res.end('Build the client first: npm run build'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 64 * 1024 });
wss.on('connection', (ws) => {
  const conn = hub.connect((m: ServerMsg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); });
  ws.on('message', (data) => {
    let msg: unknown;
    try { msg = JSON.parse(String(data)); } catch { return; }
    hub.message(conn, msg);
  });
  ws.on('close', () => hub.close(conn));
  ws.on('error', () => hub.close(conn));
});

// fixed-rate authoritative loop with catch-up (bounded)
let last = performance.now(), acc = 0;
setInterval(() => {
  const now = performance.now();
  acc += (now - last) / 1000; last = now;
  let n = 0;
  while (acc >= TICK_DT && n < 5) { hub.tick(TICK_DT); acc -= TICK_DT; n++; }
  if (n === 5) acc = 0;
}, 1000 * TICK_DT / 2);

http.listen(PORT, () => console.log(`RIFTBREAK server listening on :${PORT} (ws path /ws)${serveClient ? ' serving client from dist/' : ''}`));
