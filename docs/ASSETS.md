# Asset inventory

Style target: realistic military sci-fi — dark gunmetal panels, hazard striping, blue (VANGUARD) / orange (SPECTRE)
team lighting, emissive strips, reactor glow.

## Supplied assets
None. No models, textures, sounds or other files were supplied with the repository (it contained only an initial commit).

## Created for this project (original, procedural, in source code)
| Asset | Where | Status |
|---|---|---|
| NEXUS-09 level geometry (layout, walkways, ramps, pit, bridge, reactor, cover) | `src/shared/map/nexus09.ts`, built by `src/client/render/mapBuilder.ts` | Final layout; visuals are greybox-plus (box/wedge meshes with procedural materials) |
| Wall / floor / hazard / screen / glow textures | `src/client/render/textures.ts` (canvas-generated) | **Placeholder** — procedural, replace with authored PBR texture sets |
| Operator character model | `src/client/render/models.ts` `buildOperator` | **Placeholder** — assembled from primitive shapes (boxes/cylinders), simple procedural animation; not a detailed model |
| VK-7 rifle (world + first-person) | `models.ts` `buildRifle`, `buildViewModel` | **Placeholder** — primitive-built |
| Ammo stations, spawn pads, reactor, girders, screens | `mapBuilder.ts` | **Placeholder** — primitive-built |
| Power VFX (tracers, impacts, VOLT orb, gravity well, storm arcs) | `src/client/render/effects.ts` | Temporary — functional procedural effects |
| Sound effects (rifle, powers, hits, footsteps, UI) | `src/client/audio.ts` (WebAudio synthesis) | **Placeholder** — synthesized, replace with recorded/designed audio |
| Power icons (VOLT, GRAVITY, STORM WELL) | `src/client/ui/icons.ts` (inline SVG) | Original, usable |
| UI / HUD styling | `src/client/styles.css` | Original; uses system fonts only |

## External / third-party
No third-party art, audio or fonts are included. Code dependencies (npm): `three` (MIT), `ws` (MIT); dev tools
`vite`, `vitest`, `typescript`, `tsx` (MIT/Apache-2.0). Three.js post-processing addons (UnrealBloom) ship with
`three` under MIT.

## Replacement guidance
* Models: replace `buildOperator` / `buildRifle` with glTF loads; keep the `CharacterRig` part names
  (`torso`, `head`, `armL`, ...) or adapt `animateOperator`. Budget ≈ 15–25k tris per operator, 2 LODs.
* Textures: keep material slots in `mapBuilder.ts` (one merged mesh per material keeps draw calls low).
* Put asset files under `src/client/assets/{models,textures,audio}` and record source + licence here.
