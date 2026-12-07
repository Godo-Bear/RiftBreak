# Adding 3D models (Sketchfab or elsewhere)

Everything you see in RIFTBREAK is built in code from primitive shapes. On the real-world maps (ASHFALL JUNCTION,
GROVE PARK, KINGSWAY) you can swap any prop kind for an authored model without touching code.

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
