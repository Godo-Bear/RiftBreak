# RIFTBREAK architecture

```
src/
  shared/              deterministic game code, used by server, offline play and client prediction
    config.ts          every gameplay number (player, rifle, powers, modes). Difficulty never touches these.
    loadout.ts         weapons (stats, sights, prices), Q/E powers, gear, loadout encoding + validation
    modes.ts           mode rule sets (Team Clash, Arsenal Run, Low-G, Overcharge) and the Arsenal ladder
    cosmetics.ts       weapon skins, armour, reticles (visual only) + compact network encoding
    story/             campaign data (chapters, missions, unlock order) + MissionRunner (objectives on top of Game)
    math.ts, rng.ts    vector helpers, ray tests, seeded RNG (mulberry32)
    map/               MapDef types + NEXUS-09 layout (pure data)
    world/world.ts     static collision: AABB solids + wedge ramps, ground/ceiling queries, raycasts
    sim/               movement, Game (weapons, powers, projectiles, fields, damage, spawns), TeamClash rules
    nav/               auto-generated multi-level nav grid + A* pathfinder with path smoothing
    ai/                bot AI, split into separate systems (see below)
    match/             headless match factory, matchmaker, private lobbies
    net/protocol.ts    client/server messages, snapshots, input sanitising
  server/              authoritative Node server (Hub = transport-free core, MatchSession, accounts API, ws/http wiring in main.ts)
  worker/              Cloudflare entry: Worker (static assets + routing) and GameServer Durable Object hosting the Hub
  client/              Three.js renderer, HUD/menus, input (KB/M, gamepad, touch), offline + online drivers
tools/                 simulate.ts (headless bot statistics), e2e-smoke.mjs (browser test),
                       modes-check.ts / story-check.ts (every mode / every mission run headless)
tests/                 vitest suites
```

## Simulation
* Fixed 30 Hz tick (`TICK_DT`). `Game.step()` consumes one `InputCmd` per player and emits `GameEvent`s.
* **Humans and bots produce the same `InputCmd`.** The simulation cannot tell them apart, so bots
  get no hidden advantages: same movement, magazine, reload time, cooldowns, damage and hitboxes.
* Guns are hitscan with spread/bloom (pellets for the shotgun, bursts, semi-auto latch, melee for the knife);
  each player has two weapon slots with draw times on swap. VOLT, GRAVITY and ARC MINE are projectiles; DASH,
  MEND and SHROUD are instant. VOLT + GRAVITY fuse into STORM WELL (pull field + chain lightning, 4 s).
* Match phases: `loadout` (30 s, skipped when every connected human is ready; players frozen at spawn and a
  chosen loadout applies at once) → `warmup` (3 s) → `live` → `ended`. Mid-match loadout changes apply at respawn.
* Modes only change numbers the shared sim already uses (gravity multiplier — also used by client prediction —
  ability cooldown multiplier, win condition), so every mode is server-authoritative and bot-compatible.
* Client progression (`src/client/progress.ts`): credits / XP / owned items / Rift Pass in `localStorage`.
  When signed in, `src/client/account.ts` uploads every save (debounced, flagged dirty until acknowledged) and loads
  the account copy on sign-in; the guest profile is set aside and restored on sign-out.
* Accounts (`src/server/accounts.ts`): transport- and storage-independent `/api/*` handler over a tiny async KV
  (JSON file on Node, Durable Object storage on Cloudflare in its own `accounts` instance). PBKDF2-SHA256 (100k
  iterations, random salt), random 256-bit session tokens stored as SHA-256 hashes, 60-day expiry, failed-login
  lockout. Progress is client-produced, so the server only enforces legal loadouts (`decodeLoadout`).
* Friendly fire is blocked in `damage()` and counted in `game.diag.friendlyDamageAttempts`.
  `diag.shotsThroughWalls` counts any hitscan hit whose segment is obstructed (always expected 0).

## Bot AI (src/shared/ai)
| System | File | Responsibility |
|---|---|---|
| Perception | `perception.ts` | FOV + range + 2 LOS rays (head, chest), hearing (gunshots/explosions/footsteps), damage direction, memory with decay, per-sighting reaction delay, per-tick `track()` LOS for the engaged target |
| Decision | `bot.ts` (`decide`) | utility scores for engage, cover, retreat, flank, investigate, hold, support, roam, resupply, with hysteresis and difficulty-dependent noise |
| Navigation | `navigator.ts` | path following, separation, off-path replanning, staged stuck recovery (jump → sidestep → block node & replan → give up) |
| Combat | `bot.ts` (`combat`, `abilities`) | aim error model (settle, flick, tracking, turn-rate limit), burst fire, reloads, ability rules (lead VOLT, GRAVITY on clusters, STORM WELL when it pays off, save for fusion) |
| Team | `teamBrain.ts` | delayed callouts, focus target, flank slot allocation, under-fire signals |
| Map knowledge | `mapKnowledge.ts` | zones, hold/overwatch/flank points, per-team danger map learned from deaths, cover search |
| Orchestration | `botManager.ts` | one brain per bot-controlled slot; staggered update phases; profiling |

Personalities (Assault, Defender, Tactical, Support) weight the utility scores; difficulties (Easy, Normal,
Hard, Elite) change reaction time, perception rate, FOV, sight range, aim error, turn speed, tactics usage
and decision quality — **never** health, damage, ammo or cooldowns (`profiles.ts`).

## Networking
* Server-authoritative. Only the server (or the offline host) owns a `BotManager`, so bots cannot be duplicated.
* Clients send input batches; the server queues ≤ 6 per player and applies one per tick.
* Snapshots at 15 Hz (every 2 ticks). Client predicts its own movement and reconciles to `lastSeq`;
  other entities are interpolated 120 ms behind. Hitscan uses lag compensation (position history, ≤ 9 ticks rewind).
* Disconnect → `game.setController(id, 'bot')`: the same slot keeps playing (no new player). Reconnect
  with the stored token → slot returned to the human, substitute brain removed (`bots.sync()`).
* Messages are JSON over WebSocket (`/ws`). `/health` returns server status.

## Matchmaking
Queues are separate per team size *and* mode. `Matchmaker` waits for real players first; when a queue has enough humans for two full teams the match starts
at once, otherwise after `fillDelay` (default 12 s, `FILL_DELAY` env) humans are split across teams and bots fill
the rest. Private `Lobby`: host sets mode, team size (1–5), bot difficulty and bot fill; members choose a team or spectate;
everyone spectating gives a bot-only match. Offline practice runs the same code in the browser (`LocalDriver`).

## Cloudflare hosting
One Worker serves `dist/` through Workers Static Assets; only `/ws` and `/health` run Worker code
(`run_worker_first`). Both are forwarded to a single `GameServer` Durable Object (`idFromName('global')`) so all
players share one matchmaker. The object accepts standard WebSockets and runs the 30 Hz loop with `setInterval`
while anyone is connected or a match is still running, then stops ticking so it can be evicted. State is in memory
only: if the object is evicted or redeployed, running matches end (clients see a disconnect).
Capacity is bounded by one Durable Object's single CPU thread; a 2v2 with bots costs ≈ 0.1 ms per tick, so dozens
of concurrent matches fit, but sharding matches across objects is the next step for larger scale.

## Story campaign (src/shared/story)
A mission is an ordinary match plus an objective. `missionConfig` sizes the teams from the mission's squads (you +
allies vs the enemy squad, 1–5 a side) and sets its mode and time limit; `populateMission` adds the squads (named
bosses get fixed loadouts through `BotManager.loadoutOverrides`). `MissionRunner.step()` runs after every
`game.step()` and only reads game events and state (kills by source / target, deaths, zone occupancy, team score), so
missions use exactly the multiplayer simulation. When the objective is met or failed it ends the match with reason
`mission`. Missions run offline only (`LocalDriver` with `mission`). Unlocks live in the client profile: the campaign
loadout is limited to story unlocks plus the mission's fixed kit, while multiplayer loadouts are never limited.

## Rendering performance
* Effects (tracers, sparks, glows, arcs, bursts, projectiles, fields) are pooled and reuse shared geometry; nothing is
  created or disposed per shot. Disposing the last material of a shader makes three.js delete the compiled program,
  so per-shot materials used to force shader recompiles (frame hitches) during every firefight.
* The number of lights never changes at runtime: fields share a fixed pool of 3 point lights and every viewmodel
  (knife included) carries a muzzle light. Adding or removing a light recompiles every lit material.
* Weapon models are built once per weapon/skin/team and cloned (rigs) or cached (first-person viewmodels).
* The HUD only writes to the DOM when its markup changed; name tags move with `transform`.
* Outdoor maps (theme `sky: 'outdoor'`) are drawn by `render/outdoor.ts`: each collision box is rendered as the
  object its `style` names (car, bus, tree...), merged per prop kind and material; sky dome, sun and skyline around
  it; per-map sun / sky light / exposure in `view.applyTheme`. `render/modelSlots.ts` swaps a prop kind for a .glb
  listed in `public/models/manifest.json`; `render/weaponSlots.ts` loads the manifest's `weapons` at startup and
  `buildWeapon` fits each one over the built-in gun (keeping its optic), bumping a version that rebuilds cached guns.
  Operators' looks travel in the cosmetic code (`shared/cosmetics.ts`:
  skin + armour + (look + 1) × 256).
* Adaptive resolution: below ~50 fps the render pixel ratio steps down (to 0.6 at most), and back up above ~58 fps.
* Online, the interpolation clock for other players is smoothed so jittery packet arrival does not make them stutter.
