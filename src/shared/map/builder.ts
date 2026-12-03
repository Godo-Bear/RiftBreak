import type { RampDef, SolidDef, SolidKind } from './types';

/**
 * Small helpers for writing maps as data. Maps are built mirror-symmetric (team 0 at -Z, team 1 at +Z),
 * so `*4` helpers mirror into all four quadrants and `*2` helpers mirror through the centre point.
 */
export function mapBuilder() {
  const solids: SolidDef[] = [];
  const ramps: RampDef[] = [];
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: SolidKind, style?: string) => {
    solids.push({ min: [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], max: [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)], kind, style });
  };
  /** Box centred on (x,z), standing on height y. */
  const prop = (x: number, z: number, w: number, h: number, d: number, kind: SolidKind, style: string, y = 0) =>
    box(x - w / 2, y, z - d / 2, x + w / 2, y + h, z + d / 2, kind, style);
  /** Mirror (x, z) into the four quadrants, skipping duplicates on an axis. */
  const each4 = (x: number, z: number, fn: (x: number, z: number, sx: number, sz: number) => void) => {
    const seen = new Set<string>();
    for (const sx of [1, -1]) for (const sz of [1, -1]) {
      const k = `${sx * x},${sz * z}`;
      if (seen.has(k)) continue;
      seen.add(k);
      fn(sx * x, sz * z, sx, sz);
    }
  };
  const prop4 = (x: number, z: number, w: number, h: number, d: number, kind: SolidKind, style: string, y = 0) =>
    each4(x, z, (px, pz) => prop(px, pz, w, h, d, kind, style, y));
  /** Box mirrored into all four quadrants. */
  const box4 = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: SolidKind, style?: string) => {
    const seen = new Set<string>();
    for (const sx of [1, -1]) for (const sz of [1, -1]) {
      const a = [sx * x0, sz * z0, sx * x1, sz * z1];
      const k = [Math.min(a[0], a[2]), Math.min(a[1], a[3])].join();
      if (seen.has(k)) continue;
      seen.add(k);
      box(a[0], y0, a[1], a[2], y1, a[3], kind, style);
    }
  };
  /** Ramp from (x0,z0) at height ya to (x1,z1) at height yb along `axis`, mirrored into four quadrants. */
  const ramp4 = (x0: number, x1: number, z0: number, z1: number, axis: 'x' | 'z', ya: number, yb: number) => {
    const seen = new Set<string>();
    for (const sx of [1, -1]) for (const sz of [1, -1]) {
      const ax0 = sx * x0, ax1 = sx * x1, az0 = sz * z0, az1 = sz * z1;
      const minX = Math.min(ax0, ax1), maxX = Math.max(ax0, ax1), minZ = Math.min(az0, az1), maxZ = Math.max(az0, az1);
      const k = `${minX},${minZ}`;
      if (seen.has(k)) continue;
      seen.add(k);
      // heights follow the mirrored coordinates: the end that was at x0/z0 keeps height ya
      const startAtMin = axis === 'x' ? ax0 === minX : az0 === minZ;
      ramps.push({ minX, maxX, minZ, maxZ, axis, y0: startAtMin ? ya : yb, y1: startAtMin ? yb : ya });
    }
  };
  return { solids, ramps, box, prop, prop4, box4, ramp4, each4 };
}
