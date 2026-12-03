import { CRYO_7 } from './cryo7';
import { FOUNDRY } from './foundry';
import { HELIX_ARRAY } from './helix';
import { NEXUS_09 } from './nexus09';
import type { MapDef } from './types';

export type MapId = 'nexus09' | 'cryo7' | 'helix' | 'foundry';
export const MAPS: Record<MapId, MapDef> = { nexus09: NEXUS_09, cryo7: CRYO_7, helix: HELIX_ARRAY, foundry: FOUNDRY };
export const MAP_IDS = Object.keys(MAPS) as MapId[];
export const isMapId = (v: unknown): v is MapId => typeof v === 'string' && v in MAPS;
/** Unknown ids fall back to NEXUS-09. */
export const mapById = (id: string | undefined | null): MapDef => (isMapId(id) ? MAPS[id] : NEXUS_09);
/** Suggested team sizes per map (shown in menus). */
export const MAP_SIZES: Record<MapId, string> = { nexus09: '2v2 - 5v5', cryo7: '2v2 - 5v5', helix: '2v2 - 5v5', foundry: '1v1 - 3v3' };
