import * as THREE from 'three';

/**
 * Procedural real-world surface textures (asphalt, concrete, brick, building facades, grass...),
 * generated on canvases at load so the game ships without texture files. Each set has an albedo map
 * and a bump map derived from it. If authored textures are added later, they replace these by name.
 */
export interface UrbanTex { map: THREE.Texture; bump: THREE.Texture; tile: number }

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function finish(c: HTMLCanvasElement, aniso: number, srgb: boolean) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function noise(g: CanvasRenderingContext2D, n: number, r: () => number, amount: number) {
  const img = g.getImageData(0, 0, n, n), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const k = (r() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + k)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + k)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + k));
  }
  g.putImageData(img, 0, 0);
}

/** Soft blotches (stains, wear, moss) that wrap around the tile edges. */
function blotches(g: CanvasRenderingContext2D, n: number, r: () => number, count: number, color: string, min: number, max: number) {
  for (let i = 0; i < count; i++) {
    const x = r() * n, y = r() * n, rad = min + r() * (max - min);
    for (const [ox, oy] of [[0, 0], [n, 0], [-n, 0], [0, n], [0, -n]]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      gr.addColorStop(0, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
}

function cracks(g: CanvasRenderingContext2D, n: number, r: () => number, count: number, color: string, width = 1.5) {
  g.strokeStyle = color; g.lineWidth = width; g.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    let x = r() * n, y = r() * n, a = r() * Math.PI * 2;
    g.beginPath(); g.moveTo(x, y);
    const len = 6 + Math.floor(r() * 14);
    for (let k = 0; k < len; k++) { a += (r() - 0.5) * 1.1; x += Math.cos(a) * 7; y += Math.sin(a) * 7; g.lineTo(x, y); }
    g.stroke();
  }
}

/** Grayscale copy, contrast-stretched, used as a bump map. */
function bumpFrom(c: HTMLCanvasElement, aniso: number, invert = false) {
  const n = c.width, b = document.createElement('canvas'); b.width = b.height = n;
  const g = b.getContext('2d')!; g.drawImage(c, 0, 0);
  const img = g.getImageData(0, 0, n, n), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let v = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11);
    v = Math.max(0, Math.min(255, (v - 60) * 1.6));
    if (invert) v = 255 - v;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return finish(b, aniso, false);
}

function make(size: number, aniso: number, tile: number, draw: (g: CanvasRenderingContext2D, n: number, r: () => number) => void, seed: number): UrbanTex {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  draw(g, size, rng(seed));
  return { map: finish(c, aniso, true), bump: bumpFrom(c, aniso), tile };
}

const asphalt = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#3b3c3e'; g.fillRect(0, 0, n, n);
  noise(g, n, r, 46);
  for (let i = 0; i < n * 6; i++) { g.fillStyle = r() < 0.5 ? 'rgba(160,160,160,0.35)' : 'rgba(10,10,10,0.4)'; g.fillRect(r() * n, r() * n, 1 + r() * 2, 1 + r() * 2); }
  blotches(g, n, r, 10, 'rgba(15,15,18,0.35)', n * 0.05, n * 0.16);   // oil and damp
  blotches(g, n, r, 6, 'rgba(120,118,110,0.15)', n * 0.08, n * 0.2);  // sun-bleached wear
  for (let i = 0; i < 3; i++) { g.fillStyle = `rgba(25,25,27,${0.45 + r() * 0.3})`; const w = n * (0.12 + r() * 0.2); g.fillRect(r() * n, r() * n, w, w * (0.4 + r())); } // patches
  cracks(g, n, r, 9, 'rgba(8,8,8,0.85)', 1.6);
};

const concrete = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#8f8d87'; g.fillRect(0, 0, n, n);
  noise(g, n, r, 26);
  blotches(g, n, r, 14, 'rgba(60,56,48,0.18)', n * 0.06, n * 0.22);
  blotches(g, n, r, 8, 'rgba(200,198,190,0.14)', n * 0.05, n * 0.15);
  for (let i = 0; i < n * 2; i++) { g.fillStyle = 'rgba(40,40,40,0.35)'; g.fillRect(r() * n, r() * n, 1.5, 1.5); } // pits
  g.fillStyle = 'rgba(30,30,30,0.35)'; g.fillRect(0, n / 2 - 1, n, 2); g.fillRect(0, 0, n, 2); // form-work joints
  for (let i = 0; i < 6; i++) { g.fillStyle = 'rgba(70,64,52,0.12)'; const x = r() * n; g.fillRect(x, 0, 3 + r() * 10, n); } // rain streaks
  cracks(g, n, r, 3, 'rgba(30,30,30,0.6)', 1.2);
};

const paving = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#5c5a55'; g.fillRect(0, 0, n, n);
  const k = 4, s = n / k;
  for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) {
    const v = 150 + r() * 30;
    g.fillStyle = `rgb(${v},${v - 4},${v - 12})`; g.fillRect(x * s + 2, y * s + 2, s - 4, s - 4);
  }
  noise(g, n, r, 22);
  blotches(g, n, r, 10, 'rgba(50,48,40,0.25)', n * 0.04, n * 0.12);
  blotches(g, n, r, 6, 'rgba(70,90,40,0.18)', n * 0.02, n * 0.05); // weeds in the joints
  cracks(g, n, r, 4, 'rgba(40,40,40,0.7)', 1.2);
};

const brick = (base: [number, number, number]) => (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#7d776c'; g.fillRect(0, 0, n, n); // mortar
  const rows = 20, bh = n / rows, bw = n / 8;
  for (let y = 0; y < rows; y++) for (let x = -1; x < 9; x++) {
    const ox = (y % 2) * bw * 0.5, v = r() * 40 - 20, dark = r() < 0.08 ? -35 : 0;
    g.fillStyle = `rgb(${base[0] + v + dark},${base[1] + v * 0.6 + dark},${base[2] + v * 0.5 + dark})`;
    g.fillRect(x * bw + ox + 1.5, y * bh + 1.5, bw - 3, bh - 3);
  }
  noise(g, n, r, 30);
  blotches(g, n, r, 10, 'rgba(30,26,22,0.28)', n * 0.06, n * 0.2);   // soot
  blotches(g, n, r, 5, 'rgba(220,215,200,0.12)', n * 0.05, n * 0.14); // efflorescence
};

/** Two-storey-per-tile facade: brick or render with a row of windows (some broken or boarded up). */
const facade = (wall: (g: CanvasRenderingContext2D, n: number, r: () => number) => void, broken: number) => (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  wall(g, n, r);
  const cols = 2, rows = 2, cw = n / cols, ch = n / rows;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const wx = x * cw + cw * 0.22, wy = y * ch + ch * 0.2, ww = cw * 0.56, wh = ch * 0.58;
    g.fillStyle = 'rgba(40,36,32,0.9)'; g.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);            // reveal
    g.fillStyle = '#bdb6a8'; g.fillRect(wx - 10, wy + wh + 4, ww + 20, 10);                    // sill
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(wx - 10, wy + wh + 14, ww + 20, 40);            // drip stain
    const kind = r();
    if (kind < broken * 0.5) { // boarded up
      g.fillStyle = '#2a2622'; g.fillRect(wx, wy, ww, wh);
      for (let k = 0; k < 4; k++) { const v = 110 + r() * 40; g.fillStyle = `rgb(${v},${v * 0.78},${v * 0.55})`; g.save(); g.translate(wx + ww / 2, wy + wh * (0.15 + k * 0.23)); g.rotate((r() - 0.5) * 0.25); g.fillRect(-ww * 0.56, -wh * 0.09, ww * 1.12, wh * 0.18); g.restore(); }
    } else {
      const gr = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
      gr.addColorStop(0, '#5f7080'); gr.addColorStop(0.5, '#1f2a33'); gr.addColorStop(1, '#3a4652');
      g.fillStyle = gr; g.fillRect(wx, wy, ww, wh);
      g.fillStyle = 'rgba(255,255,255,0.12)'; g.beginPath(); g.moveTo(wx, wy + wh * 0.6); g.lineTo(wx + ww * 0.5, wy); g.lineTo(wx + ww * 0.75, wy); g.lineTo(wx, wy + wh); g.fill();
      if (kind < broken) { g.fillStyle = '#07090b'; g.beginPath(); g.moveTo(wx + ww * r(), wy); for (let k = 0; k < 7; k++) g.lineTo(wx + ww * r(), wy + wh * r()); g.fill(); }
      g.fillStyle = '#d8d2c4'; g.fillRect(wx + ww / 2 - 3, wy, 6, wh); g.fillRect(wx, wy + wh * 0.45 - 3, ww, 6); // frame
      g.strokeStyle = '#d8d2c4'; g.lineWidth = 6; g.strokeRect(wx, wy, ww, wh);
    }
  }
};

const plaster = (col: string) => (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = col; g.fillRect(0, 0, n, n);
  noise(g, n, r, 18);
  blotches(g, n, r, 12, 'rgba(40,36,30,0.22)', n * 0.05, n * 0.2);
  for (let i = 0; i < 3; i++) { // a few patches of render fallen away, showing the brick behind
    const x = r() * n, y = r() * n, w = 30 + r() * 60, h = 20 + r() * 40;
    g.save(); g.beginPath();
    for (let k = 0; k < 11; k++) { const a = (k / 11) * Math.PI * 2, rr = 0.55 + r() * 0.45; const px = x + Math.cos(a) * w * rr, py = y + Math.sin(a) * h * rr; if (k) g.lineTo(px, py); else g.moveTo(px, py); }
    g.closePath(); g.fillStyle = 'rgba(60,50,40,0.6)'; g.fill(); g.clip();
    for (let by = y - h; by < y + h; by += 8) for (let bx = x - w - ((by / 8) % 2) * 9; bx < x + w; bx += 18) { g.fillStyle = `rgba(${110 + r() * 30},${55 + r() * 15},${40},0.9)`; g.fillRect(bx + 1, by + 1, 16, 6); }
    g.restore();
  }
  for (let i = 0; i < 10; i++) { g.fillStyle = 'rgba(50,45,35,0.12)'; g.fillRect(r() * n, 0, 2 + r() * 8, n); }
};

const grass = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#4a5a2c'; g.fillRect(0, 0, n, n);
  blotches(g, n, r, 14, 'rgba(110,95,50,0.35)', n * 0.05, n * 0.18); // dry patches
  blotches(g, n, r, 10, 'rgba(40,60,22,0.4)', n * 0.05, n * 0.15);
  for (let i = 0; i < n * 9; i++) {
    const x = r() * n, y = r() * n, h = 3 + r() * 7, v = r();
    g.strokeStyle = v < 0.5 ? `rgba(${90 + r() * 50},${110 + r() * 50},${40 + r() * 20},0.8)` : `rgba(${40 + r() * 30},${60 + r() * 30},${20 + r() * 15},0.8)`;
    g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 3, y - h); g.stroke();
  }
};

const dirt = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#6b5a44'; g.fillRect(0, 0, n, n);
  noise(g, n, r, 34);
  blotches(g, n, r, 12, 'rgba(40,30,20,0.3)', n * 0.04, n * 0.15);
  for (let i = 0; i < n * 2; i++) { const v = 90 + r() * 80; g.fillStyle = `rgba(${v},${v * 0.9},${v * 0.75},0.8)`; g.beginPath(); g.arc(r() * n, r() * n, 1 + r() * 2.5, 0, Math.PI * 2); g.fill(); }
};

const wood = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  const k = 6, s = n / k;
  for (let i = 0; i < k; i++) {
    const v = 95 + r() * 40;
    g.fillStyle = `rgb(${v},${v * 0.72},${v * 0.48})`; g.fillRect(0, i * s, n, s);
    for (let j = 0; j < 30; j++) { g.strokeStyle = `rgba(40,25,10,${0.1 + r() * 0.2})`; g.lineWidth = 1; g.beginPath(); const y = i * s + r() * s; g.moveTo(0, y); g.bezierCurveTo(n * 0.3, y + (r() - 0.5) * 8, n * 0.7, y + (r() - 0.5) * 8, n, y); g.stroke(); }
    g.fillStyle = 'rgba(20,12,6,0.8)'; g.fillRect(0, i * s, n, 2);
  }
  noise(g, n, r, 20);
  blotches(g, n, r, 8, 'rgba(60,60,55,0.25)', n * 0.05, n * 0.2); // weathering
};

const rust = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#5b5f63'; g.fillRect(0, 0, n, n);
  noise(g, n, r, 22);
  blotches(g, n, r, 26, 'rgba(120,60,25,0.55)', n * 0.03, n * 0.14);
  blotches(g, n, r, 12, 'rgba(70,35,15,0.5)', n * 0.02, n * 0.08);
  for (let i = 0; i < 10; i++) { g.fillStyle = 'rgba(110,55,20,0.25)'; g.fillRect(r() * n, r() * n, 2 + r() * 4, 20 + r() * 80); }
};

const corrugated = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  rust(g, n, r);
  for (let x = 0; x < n; x += 16) { const gr = g.createLinearGradient(x, 0, x + 16, 0); gr.addColorStop(0, 'rgba(255,255,255,0.18)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0.18)'); g.fillStyle = gr; g.fillRect(x, 0, 16, n); }
};

const rubber = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#7a3a30'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < n * 14; i++) { const c = r(); g.fillStyle = c < 0.15 ? 'rgba(40,80,140,0.8)' : c < 0.3 ? 'rgba(200,180,60,0.7)' : `rgba(${100 + r() * 40},${40 + r() * 20},${35},0.8)`; g.fillRect(r() * n, r() * n, 2, 2); }
  blotches(g, n, r, 10, 'rgba(60,55,50,0.35)', n * 0.05, n * 0.2); // faded
};

const court = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#3f5c4e'; g.fillRect(0, 0, n, n);
  noise(g, n, r, 26);
  blotches(g, n, r, 14, 'rgba(70,70,70,0.35)', n * 0.05, n * 0.2);
  cracks(g, n, r, 7, 'rgba(15,20,18,0.8)', 1.4);
};

const roof = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#3a3836'; g.fillRect(0, 0, n, n);
  noise(g, n, r, 30);
  blotches(g, n, r, 14, 'rgba(20,20,20,0.4)', n * 0.05, n * 0.2);
  blotches(g, n, r, 6, 'rgba(70,80,40,0.25)', n * 0.03, n * 0.1); // moss
  g.fillStyle = 'rgba(0,0,0,0.3)'; for (let i = 0; i < n; i += n / 4) g.fillRect(i, 0, 2, n);
};

const shutter = (g: CanvasRenderingContext2D, n: number, r: () => number) => {
  g.fillStyle = '#6d7175'; g.fillRect(0, 0, n, n);
  for (let y = 0; y < n; y += 10) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, y, n, 2); g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(0, y + 2, n, 2); }
  noise(g, n, r, 20);
  blotches(g, n, r, 16, 'rgba(110,55,25,0.4)', n * 0.03, n * 0.12);
};

/** Chain-link fence (alpha). */
export function fenceTexture(aniso: number) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(170,175,175,1)'; g.lineWidth = 2.2;
  for (let i = -128; i < 256; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 128, 128); g.stroke(); g.beginPath(); g.moveTo(i + 128, 0); g.lineTo(i, 128); g.stroke(); }
  return finish(c, aniso, true);
}

/** Leaf cluster (alpha) for tree crowns and hedges. */
export function leavesTexture(aniso: number, tint: [number, number, number] = [70, 95, 40]) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!, r = rng(42);
  for (let i = 0; i < 900; i++) {
    const x = r() * 256, y = r() * 256, s = 3 + r() * 7, k = 0.6 + r() * 0.7;
    g.fillStyle = `rgba(${tint[0] * k},${tint[1] * k},${tint[2] * k},1)`;
    g.beginPath(); g.ellipse(x, y, s, s * 0.55, r() * Math.PI, 0, Math.PI * 2); g.fill();
  }
  return finish(c, aniso, true);
}

/** Spray-paint tags (original, random letterforms) for walls; transparent background. */
export function graffitiTexture(seed: number, aniso: number) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d')!, r = rng(seed);
  const pals = [['#ff4d6d', '#ffd166'], ['#06d6a0', '#118ab2'], ['#f72585', '#7209b7'], ['#fb8500', '#ffb703'], ['#e0e0e0', '#3a86ff']];
  const [a, b] = pals[Math.floor(r() * pals.length)];
  const words = ['RIFT', 'NO ENTRY', 'WE WERE HERE', 'GHOST', 'BREAK', 'LOST', 'ZONE 9', 'RUN', 'KROSS LIES', 'STAY OUT'];
  const word = words[Math.floor(r() * words.length)];
  g.font = `bold ${word.length > 6 ? 64 : 96}px Impact, 'Arial Black', sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.save(); g.translate(256, 128); g.rotate((r() - 0.5) * 0.25);
  g.lineJoin = 'round'; g.lineWidth = 18; g.strokeStyle = '#111'; g.strokeText(word, 0, 0);
  const gr = g.createLinearGradient(-200, -40, 200, 40); gr.addColorStop(0, a); gr.addColorStop(1, b);
  g.fillStyle = gr; g.fillText(word, 0, 0);
  g.lineWidth = 3; g.strokeStyle = '#fff'; g.globalAlpha = 0.6; g.strokeText(word, -3, -3);
  g.restore();
  g.globalAlpha = 1; g.fillStyle = a;
  for (let i = 0; i < 120; i++) { g.globalAlpha = r() * 0.6; g.beginPath(); g.arc(256 + (r() - 0.5) * 460, 128 + (r() - 0.5) * 200, r() * 2.5, 0, Math.PI * 2); g.fill(); } // overspray
  for (let i = 0; i < 4; i++) { g.globalAlpha = 0.7; g.fillRect(150 + r() * 220, 150 + r() * 20, 3, 30 + r() * 60); } // drips
  return finish(c, aniso, true);
}

/** Painted shop sign (original names). */
export function signTexture(text: string, bg: string, fg: string, aniso: number) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d')!, r = rng(text.length * 31);
  g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
  g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(8, 8, 496, 112);
  g.fillStyle = fg; g.font = "bold 60px 'Arial Black', Impact, sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 68);
  blotches(g, 512, r, 10, 'rgba(30,25,20,0.4)', 20, 70);
  for (let i = 0; i < 300; i++) { g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(r() * 512, r() * 128, 2, 2); }
  return finish(c, aniso, true);
}

export type UrbanSurface = 'asphalt' | 'concrete' | 'paving' | 'brick' | 'brickDark' | 'facadeBrick' | 'facadePlaster' | 'facadeConcrete'
  | 'plaster' | 'plasterBlue' | 'grass' | 'dirt' | 'wood' | 'rust' | 'corrugated' | 'rubber' | 'court' | 'roof' | 'shutter';

const cache = new Map<string, UrbanTex>();
/** Texture for a surface (cached per quality). `tile` is metres per repeat. */
export function urbanTex(kind: UrbanSurface, size: number, aniso: number): UrbanTex {
  const key = `${kind}:${size}`;
  let t = cache.get(key);
  if (t) return t;
  const D: Record<UrbanSurface, [number, (g: CanvasRenderingContext2D, n: number, r: () => number) => void]> = {
    asphalt: [6, asphalt], concrete: [4, concrete], paving: [3, paving], brick: [2, brick([128, 62, 44])], brickDark: [2, brick([84, 52, 42])],
    facadeBrick: [6, facade(brick([126, 64, 46]), 0.45)], facadePlaster: [6, facade(plaster('#a89a80'), 0.5)], facadeConcrete: [6, facade(concrete, 0.6)],
    plaster: [4, plaster('#9c8f78')], plasterBlue: [4, plaster('#6f8796')], grass: [4, grass], dirt: [4, dirt], wood: [2, wood], rust: [3, rust], corrugated: [3, corrugated],
    rubber: [3, rubber], court: [8, court], roof: [4, roof], shutter: [3, shutter],
  };
  const [tile, draw] = D[kind];
  t = make(size, aniso, tile, draw, kind.length * 101 + kind.charCodeAt(0));
  cache.set(key, t);
  return t;
}
