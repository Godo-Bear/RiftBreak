// Cosmetic catalogue. Purely visual: nothing here changes damage, speed, hitboxes or visibility.
// Team identity always stays readable: armour sets recolour plates, but visor / light strips
// stay in the team colour.

export interface WeaponSkin { id: string; name: string; price: number; body: number; poly: number; accent: number; glow: number | null; metal: number }
export interface ArmorSet { id: string; name: string; price: number; armor: number; trim: number }
export interface Reticle { id: string; name: string; price: number; shape: 'dot' | 'ring' | 'chevron' | 'cross'; color: string }

/** glow null = team colour. Index order is part of the network encoding: append only. */
export const SKINS: WeaponSkin[] = [
  { id: 'standard', name: 'Standard Issue', price: 0, body: 0x2b3036, poly: 0x15181b, accent: 0x8e979f, glow: null, metal: 0.85 },
  { id: 'carbon', name: 'Carbon Black', price: 400, body: 0x111214, poly: 0x08090a, accent: 0x3a3d42, glow: null, metal: 0.6 },
  { id: 'arctic', name: 'Arctic', price: 600, body: 0xc9d3dc, poly: 0x8b97a3, accent: 0xeef4f8, glow: 0x9fe8ff, metal: 0.4 },
  { id: 'ember', name: 'Ember', price: 900, body: 0x3a1a14, poly: 0x1d0d0a, accent: 0xb5532a, glow: 0xff5a1f, metal: 0.7 },
  { id: 'jade', name: 'Jade Circuit', price: 900, body: 0x1b3a33, poly: 0x0e1f1b, accent: 0x6fc7a8, glow: 0x3dffb0, metal: 0.75 },
  { id: 'void', name: 'Void', price: 1200, body: 0x1a1428, poly: 0x0c0914, accent: 0x6b4fb0, glow: 0xb06bff, metal: 0.8 },
  { id: 'gold', name: 'Gilded', price: 2000, body: 0x8a6a22, poly: 0x2a2217, accent: 0xffd36a, glow: 0xffe08a, metal: 1 },
  { id: 'rift', name: 'Rift Prism', price: 0, body: 0x232a40, poly: 0x10131e, accent: 0xff6ad5, glow: 0x7af7ff, metal: 0.9 },
  { id: 'relic', name: 'Relic (campaign)', price: 0, body: 0x3b3226, poly: 0x1a1510, accent: 0xc9a46a, glow: 0x7cffd8, metal: 0.95 },
];

export const ARMORS: ArmorSet[] = [
  { id: 'standard', name: 'Standard Plating', price: 0, armor: -1, trim: -1 },
  { id: 'graphite', name: 'Graphite', price: 500, armor: 0x2c2f33, trim: 0x15171a },
  { id: 'desert', name: 'Dune', price: 500, armor: 0x8a7553, trim: 0x4a3e2c },
  { id: 'arctic', name: 'Whiteout', price: 800, armor: 0xb9c3cc, trim: 0x5d6873 },
  { id: 'crimson', name: 'Crimson', price: 900, armor: 0x6e1f22, trim: 0x2e0d0f },
  { id: 'olive', name: 'Field Olive', price: 600, armor: 0x4b5536, trim: 0x262b1c },
  { id: 'chrome', name: 'Chrome', price: 1800, armor: 0xb8c0c8, trim: 0x3a4048 },
  { id: 'nebula', name: 'Nebula', price: 0, armor: 0x2e2450, trim: 0x15102a },
  { id: 'warden', name: 'Warden (campaign)', price: 0, armor: 0x2d3b45, trim: 0xb08a3c },
];

export const RETICLES: Reticle[] = [
  { id: 'dot', name: 'Red Dot', price: 0, shape: 'dot', color: '#ff3b3b' },
  { id: 'ring', name: 'Ring Dot', price: 200, shape: 'ring', color: '#ff3b3b' },
  { id: 'chevron', name: 'Chevron', price: 300, shape: 'chevron', color: '#ffb020' },
  { id: 'cross', name: 'Green Cross', price: 300, shape: 'cross', color: '#3dff6e' },
  { id: 'cyan', name: 'Cyan Ring', price: 400, shape: 'ring', color: '#3de2ff' },
  { id: 'violet', name: 'Violet Chevron', price: 0, shape: 'chevron', color: '#c58bff' },
];

// ---------------------------------------------------------------- operator appearance (free, always available)
/** How your operator looks. Every option is free; the team is always shown by the armband and shoulder patch. */
export interface Look {
  build: number; skinTone: number; hair: number; hairColor: number;
  top: number; topColor: number; pants: number; headgear: number; face: number;
}
export interface LookOption { name: string; color?: number }
const C = (name: string, color: number): LookOption => ({ name, color });
const N = (name: string): LookOption => ({ name });
/** Index order is part of the network encoding: append only, and keep each list within its bit budget. */
export const LOOK_OPTIONS: Record<keyof Look, LookOption[]> = {
  build: [N('Broad'), N('Slim')],
  skinTone: [C('Porcelain', 0xf1d3bf), C('Fair', 0xe5b897), C('Light', 0xd8a47f), C('Olive', 0xc08a5e), C('Tan', 0xa86f48), C('Brown', 0x8a5534), C('Deep', 0x6a3f26), C('Ebony', 0x4a2b1a)],
  hair: [N('Shaved'), N('Buzz Cut'), N('Short'), N('Swept'), N('Ponytail'), N('Bun'), N('Curly'), N('Long')],
  hairColor: [C('Black', 0x1a1612), C('Dark Brown', 0x3b2618), C('Brown', 0x6a4528), C('Auburn', 0x8a3a1e), C('Blonde', 0xc8a464), C('Platinum', 0xe0dccc), C('Grey', 0x8a8884), C('Dyed Blue', 0x2f5ad8)],
  top: [N('Field Jacket'), N('Hoodie'), N('T-Shirt + Vest'), N('Puffer Coat'), N('Tracksuit'), N('Plate Carrier'), N('Flannel Shirt'), N('Long Coat')],
  topColor: [C('Black', 0x1e2023), C('Charcoal', 0x3a3d42), C('Olive', 0x4b5536), C('Navy', 0x1f2c48), C('Tan', 0x9a8460), C('Maroon', 0x5e1f24), C('Grey', 0x7a7e84), C('Woodland', 0x3d4a2e)],
  pants: [C('Denim', 0x34486a), C('Black', 0x1c1d20), C('Khaki', 0x8a7a58), C('Olive', 0x4a5034), C('Grey', 0x5a5d62), C('Brown', 0x4e3a2a), C('Navy', 0x222c40), C('Sand', 0xb0a07c)],
  headgear: [N('None'), N('Beanie'), N('Cap'), N('Backwards Cap'), N('Helmet'), N('Headphones'), N('Bandana'), N('Hood')],
  face: [N('None'), N('Sunglasses'), N('Face Mask'), N('Goggles')],
};
export const LOOK_KEYS = Object.keys(LOOK_OPTIONS) as (keyof Look)[];
/** Bits per field (24 in total). */
const LOOK_BITS: Record<keyof Look, number> = { build: 1, skinTone: 3, hair: 3, hairColor: 3, top: 3, topColor: 3, pants: 3, headgear: 3, face: 2 };
export const DEFAULT_LOOK: Look = { build: 0, skinTone: 2, hair: 2, hairColor: 1, top: 0, topColor: 2, pants: 0, headgear: 0, face: 0 };

export function encodeLook(l: Partial<Look>): number {
  let code = 0, mul = 1;
  for (const k of LOOK_KEYS) { code += clampIdx(l[k] ?? DEFAULT_LOOK[k], LOOK_OPTIONS[k].length) * mul; mul *= 2 ** LOOK_BITS[k]; }
  return code;
}
export function decodeLook(code: unknown): Look {
  let c = typeof code === 'number' && Number.isInteger(code) && code >= 0 && code < 2 ** 24 ? code : encodeLook(DEFAULT_LOOK);
  const l = {} as Look;
  for (const k of LOOK_KEYS) { const span = 2 ** LOOK_BITS[k]; l[k] = clampIdx(c % span, LOOK_OPTIONS[k].length); c = Math.floor(c / span); }
  return l;
}
/** A varied look from a seed (bots, new players). */
export function lookFromSeed(seed: number): Look {
  let s = (seed * 2654435761) >>> 0;
  const next = (n: number) => { s = (s * 1664525 + 1013904223) >>> 0; return Math.floor((s / 4294967296) * n); };
  const l = {} as Look;
  for (const k of LOOK_KEYS) l[k] = next(LOOK_OPTIONS[k].length);
  if (next(3) === 0) l.face = 0; // most people show their face
  return l;
}

/**
 * Visible cosmetics travel as one integer: skin (4 bits) + armour (4 bits) + (look + 1) * 256 above them.
 * Codes below 256 (older clients) mean the default look. Arithmetic, not bit operators: codes exceed 2^31.
 */
export function encodeCosmetic(skin: number, armor: number, look = encodeLook(DEFAULT_LOOK)): number {
  const lk = Number.isInteger(look) && look >= 0 && look < 2 ** 24 ? look : encodeLook(DEFAULT_LOOK);
  return (clampIdx(skin, SKINS.length) & 15) + ((clampIdx(armor, ARMORS.length) & 15) << 4) + (lk + 1) * 256;
}
export function decodeCosmetic(code: unknown): { skin: number; armor: number; look: number } {
  const c = typeof code === 'number' && Number.isInteger(code) && code >= 0 && code < 2 ** 32 + 256 ? code : 0;
  const low = c % 256, look = Math.floor(c / 256) - 1;
  return { skin: clampIdx(low & 15, SKINS.length), armor: clampIdx(low >> 4, ARMORS.length), look: encodeLook(decodeLook(look < 0 ? encodeLook(DEFAULT_LOOK) : look)) };
}
const clampIdx = (i: number, n: number) => (Number.isInteger(i) && i >= 0 && i < n ? i : 0);
