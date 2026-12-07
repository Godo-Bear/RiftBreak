import { ASHFALL } from './ashfall';
import { CRYO_7 } from './cryo7';
import { FOUNDRY } from './foundry';
import { GROVE } from './grove';
import { HELIX_ARRAY } from './helix';
import { KINGSWAY } from './kingsway';
import { NEXUS_09 } from './nexus09';
import type { MapDef } from './types';

export type MapId = 'ashfall' | 'grove' | 'kingsway' | 'nexus09' | 'cryo7' | 'helix' | 'foundry';
export const MAPS: Record<MapId, MapDef> = {
  ashfall: ASHFALL, grove: GROVE, kingsway: KINGSWAY,
  nexus09: NEXUS_09, cryo7: CRYO_7, helix: HELIX_ARRAY, foundry: FOUNDRY,
};
export const MAP_IDS = Object.keys(MAPS) as MapId[];
/** Real-world locations (the default rotation); the sci-fi facilities stay selectable. */
export const OUTDOOR_MAPS: MapId[] = ['ashfall', 'grove', 'kingsway'];
export const isMapId = (v: unknown): v is MapId => typeof v === 'string' && v in MAPS;
/** Unknown ids fall back to NEXUS-09. */
export const mapById = (id: string | undefined | null): MapDef => (isMapId(id) ? MAPS[id] : NEXUS_09);
/** Suggested team sizes per map (shown in menus). */
export const MAP_SIZES: Record<MapId, string> = {
  ashfall: '2v2 - 5v5', grove: '2v2 - 5v5', kingsway: '2v2 - 5v5',
  nexus09: '2v2 - 5v5', cryo7: '2v2 - 5v5', helix: '2v2 - 5v5', foundry: '1v1 - 3v3',
};
