import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { TICK_DT } from '../shared/config';
import type { ServerMsg } from '../shared/net/protocol';
import { Hub } from './hub';

/**
 * RIFTBREAK dedicated server.
 *   npm run server                 - WebSocket game server on :8787
 *   npm start                      - builds the client and serves it on the same port
 * Env: PORT, FILL_DELAY (seconds before bots fill a public match), BOT_DIFFICULTY
 */
const PORT = Number(process.env.PORT ?? 8787);
const serveClient = process.argv.includes('--serve-client');
const DIST = resolve('dist');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.ico': 'image/x-icon' };

const hub = new Hub({
  fillDelay: Number(process.env.FILL_DELAY ?? 12),
  botDifficulty: (['easy', 'normal', 'hard', 'elite'].includes(process.env.BOT_DIFFICULTY ?? '') ? process.env.BOT_DIFFICULTY : 'normal') as 'normal',
});

const http = createServer((req, res) => {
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
