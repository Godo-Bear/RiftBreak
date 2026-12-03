# RIFTBREAK

Original futuristic competitive sci-fi FPS: Team Clash (1v1–5v5) on NEXUS-09, a rifle plus two powers —
**VOLT** (disrupting energy bolt) and **GRAVITY** (pull grenade) — that fuse into **STORM WELL**. Bots fill
empty slots with four personalities and four difficulties and follow the same rules as players.

## Run
Requires Node 20+.

```bash
npm install
```

Single process (build the client, serve it and the game server on http://localhost:8787):

```bash
npm start
```

Development (hot-reloading client on :5173, game server on :8787):

```bash
npm run server
```

```bash
npm run dev
```

Offline bot practice works without the server (Practice menu). Server env vars: `PORT` (8787),
`FILL_DELAY` seconds before bots fill a quick match (12), `BOT_DIFFICULTY` for quick-match bots (normal).

## Deploy to Cloudflare
`wrangler.jsonc` deploys the whole game as one Worker: the built client is served as static assets and
`/ws` + `/health` go to a Durable Object (`GameServer`, `src/worker/index.ts`) that runs the same
matchmaking/match code as the Node server. `wrangler deploy` builds the client first automatically.

From your machine (logs in to your Cloudflare account in the browser once):

```bash
npx wrangler login
```

```bash
npm run deploy
```

Or connect the GitHub repo in the Cloudflare dashboard (Workers & Pages → Create → Import a repository):
build command empty (or `npm run build`), deploy command `npx wrangler deploy`, root directory `/`.

Test locally in the Workers runtime with `npm run cf:dev` (http://localhost:8787). Settings are the
`vars` in `wrangler.jsonc` (`FILL_DELAY`, `BOT_DIFFICULTY`).

## Controls
| Action | Keyboard / mouse | Gamepad (standard) |
|---|---|---|
| Move / look | WASD / mouse | left stick / right stick |
| Fire / aim | LMB / RMB | RT / LT |
| Jump / sprint | Space / Shift | A / L3 |
| Reload | R | X |
| VOLT / GRAVITY | Q / E | LB / RB |
| STORM WELL (fuse) | F, or Q+E together | Y |
| Scoreboard / pause | Tab / Esc | Back / Start |

Touch controls appear automatically on touch devices (graphics default to LOW there).

## Docs
`docs/ARCHITECTURE.md`, `docs/ASSETS.md` (asset inventory and placeholders), `docs/TESTING.md`.
