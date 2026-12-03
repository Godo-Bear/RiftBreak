# Testing

| Command | What it does |
|---|---|
| `npm test` | vitest suites in `tests/` (≈ 10 s) |
| `npm run typecheck` | TypeScript over src, tests, tools |
| `npm run sim -- 2 elite easy 240 1` | headless bot match with per-bot statistics |
| `npm run build && NODE_PATH=$(npm root -g) npm run e2e -- <outDir>` | headless-Chromium smoke test against a real server (needs Playwright) |
| `npx wrangler dev --port 8820 --var FILL_DELAY:3` then `E2E_URL=http://127.0.0.1:8820 NODE_PATH=$(npm root -g) npm run e2e -- <outDir>` | same smoke test against the Cloudflare Worker + Durable Object in the local Workers runtime |

## Automated suites
* `tests/bots.test.ts` — full bot-vs-bot matches checked every tick: no friendly damage, no shots through walls,
  no firing without LOS, no firing with an empty magazine, no ammo above limits, cooldowns respected, reaction delays,
  no geometry penetration > 10 cm, no out-of-bounds/falling through floors, stuck episodes < 6 s, varied tactics,
  power usage, 5v5 AI cost, elite beats easy, elite reacts faster and aims better, personality differences.
* `tests/perception.test.ts` — no wallhacks (25 random occluded placements), FOV, last-known-position memory,
  reaction delay, hearing through walls, teammate sounds ignored.
* `tests/matchmaking.test.ts` — 4/3/2/1 humans in 2v2, real players first, overflow, cancel/requeue, 1v1–5v5,
  private lobbies, bot-only (all spectators), full-team and host checks.
* `tests/server.test.ts` — handshake/version, quick match bot fill, disconnect → bot substitution, reconnect
  (twice, same token) without duplicates, malformed input, private bot-only match, abandoned-match cleanup.
* `tests/rules.test.ts` — Team Clash scoring, assists, respawn timing, friendly fire, spawn protection, score/time
  limits, single end event, hazard deaths, protocol sanitising, snapshot serialisation.
* `tests/modes.test.ts` — 30 s loadout phase (waits for humans, skips when all ready, frozen players, loadout applied
  immediately), Arsenal Run ladder + knife win + time-out tiebreak, Low-G jump height, Overcharge cooldowns,
  cosmetic encoding (visual only), mode-separated matchmaking queues and lobby mode selection.
* `tests/world.test.ts` — map symmetry, levels present, raycasts, nav reachability (enemy spawn, walkway, pit and back),
  a character physically walking up the ramps to the walkway, nav nodes clear of geometry.

## Notes / tolerances
* Geometry penetration check uses a 10 cm tolerance: sub-10 cm grazes occur legitimately at step-height ledge corners
  and from floating-point contact.
* Browser test runs with software WebGL (SwiftShader); measured frame rates there (≈ 2–5 fps depending on what the camera
  sees) say nothing about real GPUs. The smoke test also covers the loadout overlay, READY, weapon swap (key 2) and the
  server applying an online loadout choice.
* `npx tsx tools/modes-check.ts [mode]` runs every mode bot-vs-bot to completion and prints how each ended.
* Not tested: real mobile devices, physical gamepads, real network latency/packet loss, more than a few concurrent matches.
