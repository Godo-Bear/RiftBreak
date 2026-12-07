# Asset inventory

Style target: realistic military sci-fi — dark gunmetal panels, hazard striping, blue (VANGUARD) / orange (SPECTRE)
team lighting, emissive strips, reactor glow.

## Supplied assets
None. No models, textures, sounds or other files were supplied with the repository (it contained only an initial commit).

## Third-party assets
| Asset | Source | Licence |
|---|---|---|
| Rajdhani UI font (500/600/700, Latin) | `@fontsource/rajdhani` (npm), bundled by Vite | SIL Open Font License 1.1 |

## Created for this project (original, procedural, in source code)
| Asset | Where | Status |
|---|---|---|
| Map set dressing for all four maps (wall trim and pilasters, pipe runs, wall consoles, ceiling ducts and cables, painted team insignia, walkway hazard paint; CRYO-7 glass cryo tanks, icicles, frost, coolant surface and vapour; FOUNDRY molten-metal surface, furnace mouths, hanging crucibles, crane rails and embers; HELIX ARRAY deck hulls, antenna masts with beacons, solar arrays, nebula sky and banded planet; NEXUS-09 reactor motes) | `src/client/render/dressing.ts` (visual only, never collision) | **Placeholder-plus** — built from primitive shapes (boxes, cylinders, cones, tubes, planes) with canvas-generated textures; not authored 3D models |
| NEXUS-09 level geometry (layout, walkways, ramps, pit, bridge, reactor, cover) | `src/shared/map/nexus09.ts`, built by `src/client/render/mapBuilder.ts` | Final layout; visuals are greybox-plus (box/wedge meshes with procedural materials) |
| Wall / floor / hazard / screen / glow textures | `src/client/render/textures.ts` (canvas-generated) | **Placeholder** — procedural, replace with authored PBR texture sets |
| Operator character (a person with a customisable look: 2 builds, 8 skin tones, 8 hair styles × 8 colours, 8 tops × 8 colours, 8 trousers, 8 headgear, 4 face gear; team armband) | `src/client/render/models.ts` `buildOperator`, options in `src/shared/cosmetics.ts` `LOOK_OPTIONS` | **Placeholder** — assembled from primitive shapes (rounded boxes, capsules, spheres), procedural animation; not a detailed or rigged model |
| Real-world maps ASHFALL JUNCTION, GROVE PARK, KINGSWAY: buildings and facades, cars, bus, truck, vans, jersey barriers, dumpsters, containers, sandbags, rubble, benches, lamp posts, trees, hedges, playground fort, slides, climbing dome, swings, basketball hoops, kiosk, bus stop, shop interiors, road markings, graffiti (original words), shop signs (invented names), sky dome, skyline and houses | `src/shared/map/{ashfall,grove,kingsway}.ts` (layout), `src/client/render/outdoor.ts` (visuals) | Layout final; visuals **placeholder-plus** — primitives with canvas textures. Each prop kind can be swapped for a .glb (see `docs/MODELS.md`) |
| Asphalt, concrete, paving, brick, plaster, facade (windows), grass, dirt, wood, rust, corrugated metal, rubber, court, roof, shutter textures | `src/client/render/urbanTex.ts` (canvas-generated) | **Placeholder** — procedural albedo + derived bump map |
| 7 guns + combat knife (world + first-person) | `src/client/render/weapons.ts` `buildWeapon`, `models.ts` `buildViewModel` | **Placeholder** — primitive-built; each gun has its own silhouette. Sights are open frames with a transparent pane + canvas reticle (holo), a lens tube (LS-3 scope, plus a CSS scope overlay) or iron posts (P4) |
| Weapon skins, armour sets, reticles | `src/shared/cosmetics.ts` | Recolours of the procedural models / canvas-drawn reticles |
| Ability icons (DASH, MINE, MEND, SHROUD) | `src/client/ui/icons.ts` | Original inline SVG |
| ARC MINE, MEND / DASH / SHROUD effects, cloak shimmer | `effects.ts`, `view.ts` | Temporary procedural effects |
| Ammo stations, spawn pads, reactor, girders, screens | `mapBuilder.ts` | **Placeholder** — primitive-built |
| Power VFX (tracers, impacts, VOLT orb, gravity well, storm arcs) | `src/client/render/effects.ts` | Temporary — functional procedural effects |
| Sound effects (rifle, powers, hits, footsteps, UI) | `src/client/audio.ts` (WebAudio synthesis) | **Placeholder** — synthesized, replace with recorded/designed audio |
| Power icons (VOLT, GRAVITY, STORM WELL) | `src/client/ui/icons.ts` (inline SVG) | Original, usable |
| UI / HUD styling | `src/client/styles.css` | Original; uses system fonts only |

## External / third-party
No third-party art, audio or fonts are included. Code dependencies (npm): `three` (MIT), `ws` (MIT); dev tools
`vite`, `vitest`, `typescript`, `tsx` (MIT/Apache-2.0). Three.js post-processing addons (UnrealBloom) ship with
`three` under MIT.

## Optional downloaded models
None are bundled. `public/models/manifest.json` ships empty. If you add models (see `docs/MODELS.md`), record each one
here with its author, source URL and licence; CC BY models must be credited in the game or its documentation.

## Replacement guidance
* Models: replace `buildOperator` / `buildWeapon` with glTF loads (keep each weapon's `sight` line and `hands` grip points); keep the `CharacterRig` part names
  (`torso`, `head`, `armL`, ...) or adapt `animateOperator`. Budget ≈ 15–25k tris per operator, 2 LODs.
* Textures: keep material slots in `mapBuilder.ts` (one merged mesh per material keeps draw calls low).
* Put asset files under `src/client/assets/{models,textures,audio}` and record source + licence here.
