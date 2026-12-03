import * as THREE from 'three';
import { Rng } from '../../shared/rng';

/**
 * Procedurally generated texture sets (albedo + roughness + bump) so the game
 * ships without third-party texture assets. Generated once at load.
 */
export interface TexSet { map: THREE.Texture; rough: THREE.Texture; bump: THREE.Texture }

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement, srgb: boolean, aniso: number): THREE.Texture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function noise(ctx: CanvasRenderingContext2D, size: number, rng: Rng, amount: number, light = true) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng.next() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + n)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + (light ? n : n * 1.1)));
  }
  ctx.putImageData(img, 0, 0);
}

/** Sci-fi wall / armour paneling with seams, bolts, wear. */
export function panelSet(base: string, seed: number, size: number, aniso: number, opts: { panels?: number; accent?: string } = {}): TexSet {
  const rng = new Rng(seed);
  const [c, g] = canvas(size), [rc, r] = canvas(size), [bc, b] = canvas(size);
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  r.fillStyle = '#8a8a8a'; r.fillRect(0, 0, size, size);
  b.fillStyle = '#808080'; b.fillRect(0, 0, size, size);
  // panel layout: recursive splits
  const rects: [number, number, number, number][] = [];
  const split = (x: number, y: number, w: number, h: number, depth: number) => {
    if (depth <= 0 || (w < size / 5 && h < size / 5) || (depth < 3 && rng.chance(0.3))) { rects.push([x, y, w, h]); return; }
    if (w > h ? rng.chance(0.8) : rng.chance(0.2)) { const s = Math.round(w * rng.range(0.3, 0.7)); split(x, y, s, h, depth - 1); split(x + s, y, w - s, h, depth - 1); }
    else { const s = Math.round(h * rng.range(0.3, 0.7)); split(x, y, w, s, depth - 1); split(x, y + s, w, h - s, depth - 1); }
  };
  split(0, 0, size, size, opts.panels ?? 4);
  for (const [x, y, w, h] of rects) {
    const shade = rng.range(-14, 14);
    g.fillStyle = `rgba(${shade > 0 ? 255 : 0},${shade > 0 ? 255 : 0},${shade > 0 ? 255 : 0},${Math.abs(shade) / 255})`;
    g.fillRect(x + 2, y + 2, w - 4, h - 4);
    r.fillStyle = `rgb(${120 + shade * 3},${120 + shade * 3},${120 + shade * 3})`; r.fillRect(x + 2, y + 2, w - 4, h - 4);
    // seams
    g.strokeStyle = 'rgba(0,0,0,0.65)'; g.lineWidth = 3; g.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    g.strokeStyle = 'rgba(255,255,255,0.07)'; g.lineWidth = 1; g.strokeRect(x + 4, y + 4, w - 8, h - 8);
    b.strokeStyle = '#202020'; b.lineWidth = 4; b.strokeRect(x + 1, y + 1, w - 2, h - 2);
    r.strokeStyle = '#d0d0d0'; r.lineWidth = 3; r.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    // bolts in corners of larger panels
    if (w > size / 6 && h > size / 6) {
      for (const [bx, by] of [[x + 9, y + 9], [x + w - 9, y + 9], [x + 9, y + h - 9], [x + w - 9, y + h - 9]]) {
        g.fillStyle = 'rgba(0,0,0,0.5)'; g.beginPath(); g.arc(bx, by, 3.2, 0, 7); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(bx - 0.8, by - 0.8, 1.6, 0, 7); g.fill();
        b.fillStyle = '#c8c8c8'; b.beginPath(); b.arc(bx, by, 3, 0, 7); b.fill();
      }
    }
    // occasional vent slats / accent stripes
    if (rng.chance(0.12) && w > size / 5) {
      for (let i = 0; i < 6; i++) { g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x + 14, y + 14 + i * 9, w - 28, 4); b.fillStyle = '#303030'; b.fillRect(x + 14, y + 14 + i * 9, w - 28, 4); }
    } else if (opts.accent && rng.chance(0.15)) {
      g.fillStyle = opts.accent; g.globalAlpha = 0.55; g.fillRect(x + 8, y + h - 16, Math.min(w - 16, 60), 5); g.globalAlpha = 1;
    }
  }
  // scratches and grime
  for (let i = 0; i < 70; i++) {
    const x = rng.range(0, size), y = rng.range(0, size), l = rng.range(4, 30), a = rng.range(0, Math.PI);
    g.strokeStyle = `rgba(255,255,255,${rng.range(0.03, 0.09)})`; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  const grime = g.createLinearGradient(0, 0, 0, size);
  grime.addColorStop(0, 'rgba(0,0,0,0)'); grime.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = grime; g.fillRect(0, 0, size, size);
  noise(g, size, rng, 10); noise(r, size, rng, 22);
  return { map: tex(c, true, aniso), rough: tex(rc, false, aniso), bump: tex(bc, false, aniso) };
}

/** Industrial floor: diamond tread plates with grated service strips. */
export function floorSet(seed: number, size: number, aniso: number): TexSet {
  const rng = new Rng(seed);
  const [c, g] = canvas(size), [rc, r] = canvas(size), [bc, b] = canvas(size);
  g.fillStyle = '#2a3038'; g.fillRect(0, 0, size, size);
  r.fillStyle = '#9a9a9a'; r.fillRect(0, 0, size, size);
  b.fillStyle = '#808080'; b.fillRect(0, 0, size, size);
  const half = size / 2;
  for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++) {
    const ox = px * half, oy = py * half;
    // tread pattern
    const step = size / 32;
    for (let y = 0; y < half; y += step) for (let x = 0; x < half; x += step) {
      const odd = ((x + y) / step) % 2 === 0;
      g.save(); g.translate(ox + x + step / 2, oy + y + step / 2); g.rotate(odd ? 0.7 : -0.7);
      g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(-step * 0.3, -1.5, step * 0.6, 3); g.restore();
      b.save(); b.translate(ox + x + step / 2, oy + y + step / 2); b.rotate(odd ? 0.7 : -0.7);
      b.fillStyle = '#b0b0b0'; b.fillRect(-step * 0.3, -1.5, step * 0.6, 3); b.restore();
    }
    g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 4; g.strokeRect(ox + 2, oy + 2, half - 4, half - 4);
    b.strokeStyle = '#1a1a1a'; b.lineWidth = 6; b.strokeRect(ox + 2, oy + 2, half - 4, half - 4);
    r.fillStyle = `rgb(${130 + rng.range(-20, 20)},130,130)`; r.fillRect(ox + 4, oy + 4, half - 8, half - 8);
  }
  // wear patches
  for (let i = 0; i < 18; i++) {
    const x = rng.range(0, size), y = rng.range(0, size), rad = rng.range(20, 80);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(160,170,180,0.08)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    const rr = r.createRadialGradient(x, y, 0, x, y, rad);
    rr.addColorStop(0, 'rgba(60,60,60,0.5)'); rr.addColorStop(1, 'rgba(0,0,0,0)');
    r.fillStyle = rr; r.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  noise(g, size, rng, 12); noise(r, size, rng, 20);
  return { map: tex(c, true, aniso), rough: tex(rc, false, aniso), bump: tex(bc, false, aniso) };
}

export function hazardTexture(aniso: number): THREE.Texture {
  const [c, g] = canvas(128);
  g.fillStyle = '#16181b'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#d9a514';
  for (let i = -4; i < 8; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32 + 16, 0); g.lineTo(i * 32 + 16 + 128, 128); g.lineTo(i * 32 + 128, 128); g.fill(); }
  noise(g, 128, new Rng(5), 26);
  return tex(c, true, aniso);
}

/** Wall display panel with facility branding (original artwork). */
export function screenTexture(team: number, aniso: number): THREE.Texture {
  const [c, g] = canvas(256);
  const col = team === 0 ? '#2fa8ff' : team === 1 ? '#ff7a1a' : '#7fe3ff';
  g.fillStyle = '#03070c'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = col; g.globalAlpha = 0.25; g.lineWidth = 1;
  for (let y = 0; y < 256; y += 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
  g.globalAlpha = 1;
  g.strokeStyle = col; g.lineWidth = 6;
  g.beginPath(); g.moveTo(128, 40); g.lineTo(200, 112); g.lineTo(128, 184); g.lineTo(56, 112); g.closePath(); g.stroke();
  g.fillStyle = col; g.beginPath(); g.moveTo(118, 70); g.lineTo(146, 70); g.lineTo(132, 104); g.lineTo(152, 104); g.lineTo(112, 156); g.lineTo(122, 118); g.lineTo(104, 118); g.closePath(); g.fill();
  g.font = 'bold 26px sans-serif'; g.textAlign = 'center';
  g.fillText(team === 0 ? 'VANGUARD' : team === 1 ? 'SPECTRE' : 'NEXUS-09', 128, 222);
  g.font = '12px monospace'; g.globalAlpha = 0.7; g.fillText('RIFT CONTAINMENT // CLASS IV', 128, 244);
  return tex(c, true, aniso);
}

export function glowTexture(): THREE.Texture {
  const [c, g] = canvas(64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
