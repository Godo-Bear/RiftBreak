import type { Vec3 } from '../math';

export type SolidKind = 'floor' | 'wall' | 'cover' | 'coverLow' | 'structure' | 'rail' | 'reactor' | 'pillar' | 'walkway';

/** Axis-aligned solid box. Used for collision, line of sight and rendering. */
export interface SolidDef {
  min: [number, number, number];
  max: [number, number, number];
  kind: SolidKind;
  /** Optional render style hint (e.g. 'crate', 'rack', 'barrier'). */
  style?: string;
}

/** Wedge-shaped ramp. Solid beneath its sloped top surface. */
export interface RampDef {
  minX: number; maxX: number; minZ: number; maxZ: number;
  axis: 'x' | 'z';
  /** Height at the min end and max end of the axis. */
  y0: number; y1: number;
  /** Optional render style ('stairs', 'slide', 'bowl'...). Visual only. */
  style?: string;
}

export interface ZoneDef {
  id: string; name: string;
  min: [number, number]; max: [number, number];
  yMin: number; yMax: number;
  kind: 'base' | 'lane' | 'center' | 'high' | 'low';
  /** 0..1 tactical importance used by the AI when choosing where to fight. */
  importance: number;
  team?: number;
}

export interface SpawnDef { team: number; pos: Vec3; yaw: number }
export interface HazardDef { kind: 'plasma'; center: Vec3; radius: number; yMin: number; yMax: number; dps: number }
export interface LightDef { pos: Vec3; color: number; intensity: number; distance: number }
export interface TacticalPointDef { pos: Vec3; type: 'hold' | 'overwatch' | 'flank'; team?: number; facingYaw?: number }

/** Visual theme (rendering only; gameplay never reads it). */
export interface MapTheme {
  background: number; fog: number; fogDensity: number;
  /** Tints for floor and wall panels. */
  floor: number; wall: number;
  /** Neutral accent (bridges, rails, edge lights) and hazard colour. */
  neutral: number; hazard: number;
  /** 'ceiling' = indoor girders and lamps, 'space' = open starfield, 'outdoor' = sky dome, sun and skyline. */
  sky: 'ceiling' | 'space' | 'outdoor';
  /** Set dressing family for the renderer (visual only; never affects collision). */
  style?: 'lab' | 'cryo' | 'foundry' | 'orbital' | 'city' | 'park' | 'street';
  /** Outdoor lighting: sky gradient, sun and fill. Defaults to the indoor rig when absent. */
  outdoor?: OutdoorLight;
}

export interface OutdoorLight {
  skyTop: number; skyHorizon: number;
  sun: number; sunIntensity: number;
  /** Direction towards the sun (any length). */
  sunDir: [number, number, number];
  hemiSky: number; hemiGround: number; hemi: number;
  ambient: number;
  /** 0..1 cloud cover painted on the sky dome. */
  clouds: number;
  /** Lit windows / street lamps on (dusk, night). */
  lampsOn?: boolean;
}

export interface MapDef {
  id: string;
  name: string;
  description: string;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  killY: number;
  solids: SolidDef[];
  ramps: RampDef[];
  zones: ZoneDef[];
  spawns: SpawnDef[];
  hazards: HazardDef[];
  lights: LightDef[];
  ammoStations: Vec3[];
  tacticalPoints: TacticalPointDef[];
  /** Landmark used for rendering (central reactor or antenna). */
  reactor?: { pos: Vec3; radius: number; height: number; style?: 'reactor' | 'antenna' };
  theme?: MapTheme;
  /** Team wall displays (team 2 = neutral). */
  screens?: { pos: Vec3; rotY: number; team: number }[];
  /** Visible liquid surfaces (molten metal, coolant). Damage still comes only from `hazards`. */
  liquids?: { min: [number, number]; max: [number, number]; y: number }[];
}
