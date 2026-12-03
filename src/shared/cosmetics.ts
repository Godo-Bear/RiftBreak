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

/** Visible cosmetics travel as one small integer: skin (4 bits) | armour (4 bits). */
export function encodeCosmetic(skin: number, armor: number): number {
  return (clampIdx(skin, SKINS.length) & 15) | ((clampIdx(armor, ARMORS.length) & 15) << 4);
}
export function decodeCosmetic(code: unknown): { skin: number; armor: number } {
  const c = typeof code === 'number' && Number.isInteger(code) && code >= 0 && code < 256 ? code : 0;
  return { skin: clampIdx(c & 15, SKINS.length), armor: clampIdx(c >> 4, ARMORS.length) };
}
const clampIdx = (i: number, n: number) => (Number.isInteger(i) && i >= 0 && i < n ? i : 0);
