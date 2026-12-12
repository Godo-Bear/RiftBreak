# Adding 3D models (Sketchfab or elsewhere)

Everything you see in RIFTBREAK is built in code from primitive shapes. You can swap the **weapons** (everywhere) and
the **props** on the real-world maps (ASHFALL JUNCTION, GROVE PARK, KINGSWAY) for authored models without touching code.

## How it works
1. Download the model in **glTF binary (.glb)** format. On Sketchfab, *Download 3D Model* → *glTF* gives a zip with a
   `.gltf`; *Autoconverted format (glb)* gives a `.glb` directly. Prefer `.glb` (one file).
2. Put the file in `public/models/` (e.g. `public/models/sedan.glb`).
3. List it in `public/models/manifest.json` under the slot it should replace:

   ```json
   {
     "slots": {
       "car": { "file": "sedan.glb" },
       "tree": { "file": "oak.glb", "height": 7 },
       "bus": { "file": "bus.glb", "rotY": 3.14159 }
     }
   }
   ```

4. `npm run build` (or `npm run dev`) — Vite copies `public/` into the build.

Each model is scaled to fit the slot's collision box, set on its floor and turned so its long side lies along the
box's long side; the procedural version of that kind is hidden. **Collision never changes** — it always comes from the
map data, so a model that is much bigger or smaller than the box will look wrong (bullets stop at the box, not the
mesh). Options per slot: `height` (metres; overrides fitting to the box height — use it for trees), `rotY` (radians,
if the model faces the wrong way), `scale` (multiplier after fitting).

### Slots
| Map | Slots |
|---|---|
| All three | `car`, `carWreck`, `van`, `jersey`, `dumpster`, `crate`, `sandbag`, `lamppost`, `tree`, `bench` |
| ASHFALL JUNCTION | `bus`, `container`, `rubble`, `firebarrel`, `planter`, `counter` |
| GROVE PARK | `hedge`, `kiosk`, `hoop`, `swingpost`, `rider`, `dome`, `ballrack`, `lowwall`, `post` |
| KINGSWAY | `truck`, `taxi`, `busstop`, `mailbox`, `shelf`, `shelfLow`, `support` |

Buildings, walls, floors, stairs, slides and the overpass are map geometry, not slots.

### Keep it fast
* Aim for under ~5k triangles per vehicle and ~2k per small prop; every placement is a full copy.
* Textures 1K (2K at most). Big 4K PBR sets cost a lot of memory in a browser.
* Players' characters are **not** a slot yet: a rigged character needs its skeleton mapped to the game's animation
  (`animateOperator` in `src/client/render/models.ts`) or Mixamo animations played through `THREE.AnimationMixer`, and
  the appearance options would have to be rebuilt as model variants. That is a code change, not a drop-in.

## Weapons
List a model per weapon under `"weapons"` in the same `public/models/manifest.json`:

```json
{
  "slots": {},
  "weapons": {
    "vk7":   { "file": "assault-rifle.glb" },
    "rk9":   { "file": "smg.glb" },
    "ls3":   { "file": "sniper.glb" },
    "bv12":  { "file": "shotgun.glb", "rotY": 3.14159 },
    "bx3":   { "file": "burst-rifle.glb" },
    "hx2":   { "file": "lmg.glb" },
    "p4":    { "file": "pistol.glb" },
    "knife": { "file": "knife.glb" }
  }
}
```

| Id | Weapon | Id | Weapon |
|---|---|---|---|
| `vk7` | VK-7 assault rifle | `bx3` | BX-3 burst rifle |
| `rk9` | RK-9 SMG | `hx2` | HX-2 light machine gun |
| `ls3` | LS-3 marksman rifle (scope) | `p4` | P4 pistol |
| `bv12` | BV-12 pump shotgun | `knife` | Combat knife |

One file replaces that weapon **in first person, in other players' hands and on the menu character**. The game turns the
model so its long side points forwards, scales it to the length of the built-in gun, lines the front ends up and
centres it on the built-in gun's height, so most models need no settings at all. Units do not matter (a model made in
centimetres is scaled down the same way).

Options per weapon (all optional):
* `rotY` — radians. `3.14159` if the gun points **backwards** (barrel towards the camera).
* `rotZ` / `rotX` — radians, if the model lies on its side or is tilted (`1.5708` = a quarter turn).
* `scale` — multiplier after fitting, e.g. `1.1` for a slightly longer gun.
* `offset` — `[x, y, z]` metres to nudge it after fitting: `+y` up, `-z` forwards (e.g. `[0, -0.02, 0]` to lower it 2 cm).
* `keepSight` — the built-in optic (holo sight, scope or iron sights) stays on top of the model by default, so aiming
  down sights still looks through a clear sight at the exact aim point. Set `false` to hide it and use the model's own
  sight; then also set `sightY` (the height of the aim line, in metres) if the model's sight is higher or lower.
* What does not change: damage, range, recoil, the muzzle position tracers come from (except by `offset`). Weapon
  **skins** recolour only the built-in guns — an authored model keeps its own colours — and there is no magazine
  animation on reload for authored models.

Packs: one file usually holds every gun. Open it in Blender, keep one gun, *File → Export → glTF 2.0 (.glb)*, repeat
per gun (several entries may also point at the same file). Keep each gun under ~5k triangles; it is drawn for every
player.

## The full list for the whole game
Everything the game draws, and which model would replace it. **Drop-in** means it works today through
`manifest.json`; **needs code** means the game has to be changed to load it (ask and it can be added).

| # | What | How many | Status | Notes |
|---|---|---|---|---|
| 1 | Rigged human character (player/bot body) | 1 base, ideally male + female | needs code | Humanoid skeleton (Mixamo-compatible). Biggest visual upgrade. |
| 2 | Character animations | ~12 clips | needs code | From [Mixamo](https://www.mixamo.com) (free): idle, walk, run, strafe left/right, run backwards, crouch, jump, fall, death, rifle aim, rifle fire, reload. |
| 3 | First-person arms | 1 rigged pair | needs code | Shown on screen all the time; keep under ~5k tris. |
| 4 | Weapons (first and third person) | 8 | **drop-in** (see *Weapons* below) | VK-7 assault rifle · RK-9 SMG · LS-3 marksman rifle with scope · BV-12 pump shotgun · BX-3 burst rifle · HX-2 light machine gun · P4 pistol · combat knife. One model each; the same mesh can be used in hand and on the character. |
| 5 | Power gadgets | 4 small props | needs code | VOLT bolt (glowing orb is fine as is), GRAVITY grenade, ARC MINE (a disc mine), MEND emitter. Low priority; the effects matter more than the mesh. |
| 6 | Vehicles | 5–6 | drop-in | `car`, `carWreck`, `taxi`, `van`, `truck`, `bus`. |
| 7 | Street furniture | ~12 | drop-in | `lamppost`, `bench`, `busstop`, `mailbox`, `dumpster`, `jersey` (concrete barrier), `crate`, `sandbag`, `firebarrel`, `planter`, `container`, `rubble`. |
| 8 | Park and playground | ~9 | drop-in | `tree`, `hedge`, `swingpost`, `rider`, `dome`, `hoop`, `kiosk`, `ballrack`, `post`. |
| 9 | Shop interiors | 3 | drop-in | `shelf`, `shelfLow`, `counter`. |
| 10 | Sci-fi maps (NEXUS-09, CRYO-7, HELIX, FOUNDRY) | crates, terminals, pipes, consoles | needs code | These maps have no model slots yet; they are out of the default rotation, so lowest priority. |

Suggested order: 4 (weapons) → 1–3 (character, animations, arms) → 6–9 (drop-in props, any time) → 5 → 10.

### Weapons (item 4)
* [Low-Poly Weapon Asset Pack — r2detta](https://sketchfab.com/3d-models/low-poly-weapon-asset-pack-762c43cc1532421eb0452b64e2bdd483) — rifles, snipers, shotguns, pistols, machine guns; untextured (the game can colour it). Best single pack for all 8.
* [Low poly guns pack 2 — MedSamer](https://sketchfab.com/3d-models/low-poly-guns-pack-2-fb1083f11e07489cba81ac7739e89a76) — 9 guns incl. a shotgun.
* [Lowpoly Simple Weapons Pack — BetelgeuseMan](https://sketchfab.com/3d-models/lowpoly-simple-weapons-pack-cacccaacd0fe40caac502e4de3e79cee) — rifle, SMG, pistol; very light (~680 tris).
* [Stylized Low Poly Toon Weapon Pack — Kelni](https://sketchfab.com/3d-models/stylized-low-poly-toon-weapon-pack-684b7b97999e46acbd6a90a4ecbb1471) — includes a combat knife and a grenade; cartoon style.
* Avoid real-brand replicas with logos; pick generic designs that fit invented names like VK-7.

### First-person arms (item 3)
* [Rigged Low Poly FPS Hands — hvarley](https://sketchfab.com/3d-models/rigged-low-poly-fps-hands-c0d32b85e1ff4c4aa710d416545104b1) — CC BY (the gun in the scene is not theirs).
* [First Person arms — DJMaesen](https://sketchfab.com/3d-models/first-person-arms-e3c42c05b22944e5839deb8e003f0987) — ~7.2k tris, 2K textures.
* [Low-poly FPS Arms (Rigged) — INKXO](https://sketchfab.com/3d-models/low-poly-fps-arms-rigged-ae2aab6803334a52b0ad517c3489b5a3) — ~4k tris; licence not confirmed, check the page.

### Sci-fi maps (item 10)
* [Sci-Fi Interior Pack LowPoly — noahm1216](https://sketchfab.com/3d-models/sci-fi-interior-pack-lowpoly-a56f351b52c345e988f4bba7004262f0) — crates and a terminal; its description and licence field disagree, check before use.
* [Low Poly Functional Props – Sci-Fi Mission Pack](https://sketchfab.com/3d-models/low-poly-functional-props-sci-fi-mission-pack-a08155f445b64e4b8fd9ebbd60408bfd) — switches, levers, panels.
* Not usable: [Sci-fi Props Pack — Xavi Pujadas](https://sketchfab.com/3d-models/sci-fi-props-pack-87755887f46e4af7a78bffd21ca7b86a) is NonCommercial-NoDerivs.

## Licences — read before downloading
* **CC BY (Attribution)**: free to use, including commercially, but you **must credit the author** (name, model title,
  link, licence). Add the credit to `docs/ASSETS.md` and, if you publish the game, to an in-game credits screen.
* **CC BY-SA**: also requires sharing derivatives under the same licence — avoid for game assets unless you accept that.
* **CC BY-NC**: no commercial use. **Standard / Editorial (Sketchfab Store)**: paid or restricted.
* Avoid models "ripped" from commercial games, even if they are labelled CC BY — the uploader cannot grant those rights.
* Always check the licence shown on the model page itself on the day you download; authors can change it.

## Recommended free models (Sketchfab, checked December 2026)
These were found by searching Sketchfab and are listed there as free downloads under CC Attribution, except where noted.
I have not downloaded or tested them in the game; check each page's licence, polycount and format before use.

### Vehicles (slots `car`, `carWreck`, `taxi`, `van`)
* [Low poly car — UmbyZ](https://sketchfab.com/3d-models/low-poly-car-1d9e1c642df647b2b297fcb0b44578d5) — ~2.4k tris.
* [Low-Poly Car — CezarBlack](https://sketchfab.com/3d-models/low-poly-car-8f5404503dcd4346bfa55aff544d82a5) — ~2.2k tris.
* [[Low Poly] Car — ThatOne3DModeller](https://sketchfab.com/3d-models/low-poly-car-dc9e254f7fa64f6fb3b0bc8c6982e8f0) — ~1.5k tris, separate wheels.
* [Low Poly - Cars — tadeus](https://sketchfab.com/3d-models/low-poly-cars-60b8c30a9a4742268522af15e13d4737) — a set (~8.3k tris total); split into one file per car.
* [Low-poly car — AfBu](https://sketchfab.com/3d-models/low-poly-car-63aa8174e28e4b5ba6298b465ba4e46e) — old-school car, ~2.8k tris (good for `carWreck`).

### City props (slots `bus`, `jersey`, `dumpster`, `busstop`, `bench`, `lamppost`...)
* [Modular Low Poly City — mlkjaffer](https://sketchfab.com/3d-models/modular-low-poly-city-25aa718e35ce4953bb7cc76a5ab95430) — includes a bus and road barriers.
* [Simple Low Poly City Pack — Rafael 3D](https://sketchfab.com/3d-models/simple-low-poly-city-pack-3d8cb416cb0f41af905ccbc8c20726d4) — includes a dumpster.
* [Free Lowpoly City Props Pack — MaHa](https://sketchfab.com/3d-models/free-lowpoly-city-props-pack-by-maha-c81469186c6f442e88dc8a29fedcd082) — bus stop, barriers, bins; check the licence on the page.
* [PBR Street Props Pack (Game Ready) — MadeByYeshe](https://sketchfab.com/3d-models/pbr-street-props-pack-game-ready-8013d8e6af4645d1a7c3d5b24054bfc8) — 37 props incl. a dumpster; PBR, heavier; check the licence on the page.

Packs contain many objects in one file: open the pack in Blender (free), delete everything except the one object you
want, and *File → Export → glTF 2.0 (.glb)*, once per slot.

### Playground (GROVE PARK: `swingpost`, `rider`, `dome`)
* [Playground — JanStano](https://sketchfab.com/3d-models/playground-965816aa987644c59de6eb9e844619ae) — wooden play structure with slide and swings, 776 tris (decorative; the fort itself is map geometry).
* [Swing — Kroko.blend](https://sketchfab.com/3d-models/swing-5922417d923e495c9ac32d5073f227e3) — swing set, ~1.7k tris.
* [spring swing — KALTPD](https://sketchfab.com/3d-models/spring-swing-ebf13d58cd7d4c53aae564193c9c0aa1) — spring rider (`rider` slot); check the licence on the page.

### Characters (future work — not a drop-in, see above)
* [Low Poly Soldier Fully Rigged — OldTÜRK34](https://sketchfab.com/3d-models/low-poly-soldier-fully-rigged-1e027d9036254792bd26f66731092e12) — ~7.6k tris, said to include Mixamo animations.
* [Stylized Soldier Rigged — speedinfected](https://sketchfab.com/3d-models/stylized-soldier-rigged-fba4a9304cf340558f7e5a0a42962bc1).
* [soldier low poly mesh game ready 4k PBR rigged — kolopolo](https://sketchfab.com/3d-models/soldier-low-poly-mesh-game-ready-4k-pbr-rigged-ca94a10b1bbf428fad5a63158fb691ef) — 4K textures; downscale them.
* Avoid "German Bundeswehr soldier - rigged" — its page says it was ripped from a commercial game.
* Alternative: build original characters with free tools (Blender, MakeHuman — CC0 output) and animate with Mixamo.
