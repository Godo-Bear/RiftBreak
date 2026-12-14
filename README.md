# RIFTBREAK

Original futuristic competitive sci-fi FPS (1v1–5v5). Bots fill empty slots with four personalities
and four difficulties and follow the same rules as players.

* **Real-world maps (default rotation):** ASHFALL JUNCTION (abandoned downtown crossroads: wrecked bus, ruined
  brick buildings with upper floors, back alleys) · GROVE PARK (playground fort with slides, skate bowl, basketball
  court, swings) · KINGSWAY (shopping street at dusk under a highway overpass, enterable shops). Quick Match and
  Random pick from these.
* **Facility maps (pick by name):** NEXUS-09 (rift reactor, central plasma pit) · CRYO-7 (frozen vault split by a
  coolant trench) · HELIX ARRAY (floating orbital decks, falling off is fatal) · FOUNDRY (compact smelting works around
  a molten channel, best for 1v1–3v3). These are available in Practice and Private Match.
* **Appearance:** choose your operator's build, skin tone, hair and hair colour, top and colour, trousers, headgear
  and face gear (all free; Home → Appearance). Everyone sees it online; bots get random looks. The team is
  always shown by a glowing armband and patch. Characters are built from primitive shapes, not authored models.
* **Home screen:** a slow street-level camera tour of one of the real-world maps, your own operator standing with
  your current loadout, Quick Match / Story (with your next mission) / Practice / Private Match, and tabs for
  Loadout, Appearance, Shop and Rift Pass.
* **Drop-in 3D models:** every weapon (first and third person) and the props on the real-world maps can be replaced with `.glb` files — see `docs/MODELS.md`, which also lists every
  model the whole game could use.
* **Modes:** Team Clash · Arsenal Run (every kill swaps your gun down a ladder; a knife kill at the end wins) ·
  Low-G Clash (35% gravity) · Overcharge (ability cooldowns ×0.35). All modes work online and offline with bots.
* **Loadout phase:** every match opens with a 30 s loadout screen (skipped as soon as every human is ready).
* **Weapons:** VK-7 rifle, RK-9 SMG, LS-3 marksman (scope), BV-12 shotgun, BX-3 burst rifle, HX-2 LMG, P4 pistol,
  combat knife. Primary + secondary slot; the secondary starts as the knife and can hold any gun.
* **Powers:** Q = VOLT / PHASE DASH / ARC MINE, E = GRAVITY / MEND / SHROUD; VOLT + GRAVITY fuse into
  **STORM WELL**. Gear: extended mags, quick hands, stim regen, light stride.
* **Story campaign:** *Signal from NEXUS-09*, 5 chapters × 5 missions played offline against bots in the
  city above the NEXUS-09 lab — its streets (ASHFALL JUNCTION), park (GROVE PARK) and high street (KINGSWAY) — (kill, survive,
  hold-the-zone, team-score, boss and Arsenal objectives; asymmetric squads; up to 3 stars per mission). Guns, powers
  and gear unlock as you progress; the finale chapters award a campaign-only armour and weapon skin. Three campaign
  difficulties (Recruit / Operative / Veteran) shift enemy skill.
* **Multiplayer has everything:** online matches and offline practice offer every weapon, power and gear from the start.
* **Progression:** credits and XP from every match and mission; a cosmetics shop (weapon skins, armour, reticles —
  no weapons are sold) and a free 30-tier Rift Pass. Credits cannot be bought with real money.
* **Accounts:** create an account with email, username and password to save progress (campaign, credits, Rift Pass,
  cosmetics, loadouts) on the server and sign in on any device. Guests keep playing with progress stored in the
  browser; a new account takes over the guest's progress. Passwords are hashed with PBKDF2-SHA256 and only hashed
  session tokens are stored. There is no email service, so emails are not verified and there is no password reset.
  Accounts are stored in `data/accounts.json` (Node server, `ACCOUNTS_FILE` to change) or in a Durable Object
  (Cloudflare). Progress is still produced by the client, so it is not cheat-proof; the server validates that
  loadouts are legal.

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
| Fire / aim down sights | LMB / RMB | RT / LT |
| Primary / secondary weapon | 1 / 2, mouse wheel | Y |
| Jump / sprint | Space / Shift | A / L3 |
| Crouch (hold) — lower eye and hitbox, tighter spread, slower walk | C | B |
| Reload | R | X |
| Q power / E power | Q / E | LB / RB |
| STORM WELL (fuse, needs VOLT + GRAVITY) | F, or Q+E together | D-pad up |
| Scoreboard / pause | Tab / Esc | Back / Start |

Touch controls (including SWAP and a CRCH crouch toggle) appear automatically on touch devices (graphics default to LOW there).
Look sensitivity is divided by the sight's magnification while aiming.

## Docs
`docs/ARCHITECTURE.md`, `docs/ASSETS.md` (asset inventory and placeholders), `docs/MODELS.md` (adding 3D models,
recommended Sketchfab downloads), `docs/TESTING.md`.
