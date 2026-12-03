// Small allocation-conscious vector helpers shared by server, client and AI.
// Convention: Y is up. yaw = 0 looks towards -Z (matches three.js cameras),
// positive yaw turns left, positive pitch looks up.

export interface Vec3 { x: number; y: number; z: number }

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const copy3 = (o: Vec3, a: Vec3): Vec3 => { o.x = a.x; o.y = a.y; o.z = a.z; return o; };
export const set3 = (o: Vec3, x: number, y: number, z: number): Vec3 => { o.x = x; o.y = y; o.z = z; return o; };
export const add3 = (o: Vec3, a: Vec3, b: Vec3): Vec3 => set3(o, a.x + b.x, a.y + b.y, a.z + b.z);
export const sub3 = (o: Vec3, a: Vec3, b: Vec3): Vec3 => set3(o, a.x - b.x, a.y - b.y, a.z - b.z);
export const scale3 = (o: Vec3, a: Vec3, s: number): Vec3 => set3(o, a.x * s, a.y * s, a.z * s);
export const addScaled3 = (o: Vec3, a: Vec3, b: Vec3, s: number): Vec3 => set3(o, a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
export const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const len3 = (a: Vec3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const dist3 = (a: Vec3, b: Vec3): number => {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};
export const dist2D = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);
export const distSq3 = (a: Vec3, b: Vec3): number => {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
};
export const norm3 = (o: Vec3, a: Vec3): Vec3 => {
  const l = len3(a);
  return l > 1e-9 ? scale3(o, a, 1 / l) : set3(o, 0, 0, 0);
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Wrap an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/** Direction vector for a yaw/pitch view. */
export function viewDir(o: Vec3, yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return set3(o, -Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
}

/** Yaw that faces from a towards b on the XZ plane. */
export function yawTo(ax: number, az: number, bx: number, bz: number): number {
  return Math.atan2(-(bx - ax), -(bz - az));
}

/** Pitch that faces from a towards b. */
export function pitchTo(a: Vec3, b: Vec3): number {
  const h = Math.hypot(b.x - a.x, b.z - a.z);
  return Math.atan2(b.y - a.y, h);
}

/** Rotate a local (right, forward) movement into world XZ for the given yaw. */
export function localToWorldMove(yaw: number, right: number, forward: number, out: { x: number; z: number }) {
  const s = Math.sin(yaw), c = Math.cos(yaw);
  // forward = (-s, -c), right = (c, -s)
  out.x = right * c + forward * -s;
  out.z = right * -s + forward * -c;
  return out;
}

/** Inverse of localToWorldMove. */
export function worldToLocalMove(yaw: number, wx: number, wz: number, out: { right: number; forward: number }) {
  const s = Math.sin(yaw), c = Math.cos(yaw);
  out.right = wx * c + wz * -s;
  out.forward = wx * -s + wz * -c;
  return out;
}

/** Distance from point p to segment ab on the XZ plane. */
export function pointSegDist2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Ray vs axis-aligned box (slab method). Returns entry distance or -1. */
export function rayAabb(
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, maxDist: number,
): number {
  let tmin = 0, tmax = maxDist;
  if (Math.abs(dx) < 1e-9) { if (ox < minX || ox > maxX) return -1; }
  else {
    const inv = 1 / dx; let t1 = (minX - ox) * inv, t2 = (maxX - ox) * inv;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return -1;
  }
  if (Math.abs(dy) < 1e-9) { if (oy < minY || oy > maxY) return -1; }
  else {
    const inv = 1 / dy; let t1 = (minY - oy) * inv, t2 = (maxY - oy) * inv;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return -1;
  }
  if (Math.abs(dz) < 1e-9) { if (oz < minZ || oz > maxZ) return -1; }
  else {
    const inv = 1 / dz; let t1 = (minZ - oz) * inv, t2 = (maxZ - oz) * inv;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return -1;
  }
  return tmin;
}

/** Ray vs sphere. Returns distance or -1. Direction must be normalised. */
export function raySphere(o: Vec3, d: Vec3, cx: number, cy: number, cz: number, r: number, maxDist: number): number {
  const lx = o.x - cx, ly = o.y - cy, lz = o.z - cz;
  const b = lx * d.x + ly * d.y + lz * d.z;
  const c = lx * lx + ly * ly + lz * lz - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  let t = -b - s;
  if (t < 0) t = -b + s;
  return t >= 0 && t <= maxDist ? t : -1;
}

/** Ray vs vertical finite cylinder (axis Y). Returns distance or -1. */
export function rayCylinderY(o: Vec3, d: Vec3, cx: number, cz: number, y0: number, y1: number, r: number, maxDist: number): number {
  const ox = o.x - cx, oz = o.z - cz;
  const a = d.x * d.x + d.z * d.z;
  let best = -1;
  if (a > 1e-9) {
    const b = ox * d.x + oz * d.z;
    const c = ox * ox + oz * oz - r * r;
    const disc = b * b - a * c;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      for (const t of [(-b - s) / a, (-b + s) / a]) {
        if (t < 0 || t > maxDist) continue;
        const y = o.y + d.y * t;
        if (y >= y0 && y <= y1) { best = t; break; }
      }
    }
  }
  // caps
  if (Math.abs(d.y) > 1e-9) {
    for (const cy of [y0, y1]) {
      const t = (cy - o.y) / d.y;
      if (t < 0 || t > maxDist) continue;
      const x = ox + d.x * t, z = oz + d.z * t;
      if (x * x + z * z <= r * r && (best < 0 || t < best)) best = t;
    }
  }
  return best;
}
