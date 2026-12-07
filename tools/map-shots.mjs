// Renders every map from fixed viewpoints (dev tool):
//   npm run build && NODE_PATH=$(npm root -g) node tools/map-shots.mjs <outDir> [quality] [mapId,mapId]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const out = process.argv[2] ?? 'test-results/maps';
const quality = process.argv[3] ?? 'medium';
mkdirSync(out, { recursive: true });
const PORT = 8813;
const srv = spawn('npx', ['tsx', 'src/server/main.ts', '--serve-client'], { env: { ...process.env, PORT: String(PORT), ACCOUNTS_FILE: `${out}/acc.json` }, detached: true });
await new Promise((r) => srv.stdout.on('data', (d) => String(d).includes('listening') && r()));
// [name, camera position, look-at] per map; eye height ~1.6 for player views
const VIEWS = {
  ashfall: [['overview', [26, 26, -40], [0, 0, 4]], ['player', [-4, 1.6, -30], [2, 1.5, 0]], ['junction', [-6, 1.6, -9], [10, 1, 4]], ['upper', [27, 5.1, -24], [6, 1, -6]], ['ruin', [-15, 1.75, -16], [-28, 1.5, -26]]],
  grove: [['overview', [26, 20, -38], [0, 0, 2]], ['player', [-3, 1.6, -26], [0, 1.5, 0]], ['fort', [0, 4, -1.5], [12, 0, 8]], ['bowl', [-10, 1.6, -9], [-20, -1, 2]], ['court', [24, 1.6, -12], [18, 1, 4]]],
  kingsway: [['overview', [0, 26, -44], [0, 0, 6]], ['player', [-3, 1.6, -32], [0, 2, 0]], ['overpass', [-18, 6.1, -2], [10, 4, 2]], ['shop', [-24, 1.75, -22], [-11, 1.6, -12]], ['underpass', [5, 1.6, -12], [-2, 1.5, 8]]],
  nexus09: [['overview', [30, 16, -34], [0, 0, 0]], ['player', [-6, 1.6, -22], [0, 1.5, 0]], ['walkway', [22, 5.2, -12], [0, 1, 6]]],
  cryo7: [['overview', [30, 16, -46], [0, -1, 0]], ['player', [-4, 1.6, -22], [6, 1, 4]], ['mezzanine', [-25, 5.1, -12], [0, 0, 6]], ['trench', [-14, 0.5, -2.2], [0, -2, 0]]],
  helix: [['overview', [40, 20, -50], [0, 0, 0]], ['player', [-8, 1.6, -38], [0, 3, 0]], ['sniperdeck', [27, 5.6, -3], [0, 2, 10]], ['edge', [-14, 1.6, -36], [-30, -6, 0]]],
  foundry: [['overview', [26, 14, -36], [0, -1, 0]], ['player', [-5, 1.6, -18], [4, 0.5, 4]], ['gantry', [-9, 5, -15.5], [3, 0, 6]], ['channel', [1, 3.2, -9], [-2, -1.8, 0]], ['furnace', [18, 1.6, -6], [24, 1.5, -14]]],
};
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.addInitScript((q) => localStorage.setItem('rb_settings', JSON.stringify({ quality: q })), quality);
const errors = [];
p.on('pageerror', (e) => errors.push(String(e)));
await p.goto(`http://127.0.0.1:${PORT}/`);
await p.waitForSelector('[data-a=practice]');
const only = process.argv[4]?.split(',');
for (const [id, views] of Object.entries(VIEWS).filter(([id]) => !only || only.includes(id))) {
  await p.evaluate((m) => window.riftbreak.previewMap(m), id);
  for (const [name, pos, look] of views) {
    await p.evaluate(([pos, look]) => { window.riftbreak.view.debugCam = { pos, look }; document.querySelector('.screen').style.display = 'none'; }, [pos, look]);
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${out}/${id}-${name}.png` });
  }
}
console.log(errors.length ? `page errors: ${errors.join('\n')}` : 'no page errors');
await b.close(); process.kill(-srv.pid);
