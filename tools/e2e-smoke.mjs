// Browser smoke test: serves the built client, opens it in headless Chromium,
// starts offline practice (play + spectate), drives input and records results.
// Usage: npm run build && node tools/e2e-smoke.mjs [outDir]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const out = process.argv[2] ?? 'test-results';
mkdirSync(out, { recursive: true });
// E2E_URL=http://host:port tests an already running deployment (e.g. `wrangler dev --var FILL_DELAY:3`);
// otherwise the Node server is started here.
const PORT = 8811;
const BASE = process.env.E2E_URL ?? `http://localhost:${PORT}`;
let killServer = () => {};
if (!process.env.E2E_URL) {
  const server = spawn('npx', ['tsx', 'src/server/main.ts', '--serve-client'], { env: { ...process.env, PORT: String(PORT), FILL_DELAY: '3', ACCOUNTS_FILE: `${out}/accounts.json` }, stdio: 'pipe', detached: true });
  killServer = () => { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ } };
  await new Promise((r) => server.stdout.on('data', (d) => String(d).includes('listening') && r()));
}

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ' - ' + info : ''}`); };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  // software GL in CI is slow: use the LOW (mobile) preset so the simulation gets enough frames
  await page.addInitScript(() => localStorage.setItem('rb_settings', JSON.stringify({ quality: localStorage.getItem('rb_q') ?? 'low' })));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // the wrong-password check deliberately gets a 401, which Chromium logs as a resource error
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${BASE}/`);
  await page.waitForSelector('[data-a=practice]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/01-menu.png` });
  check('main menu renders', true);

  // ---- practice: play 1 human + 3 bots (2v2)
  await page.click('[data-a=practice]');
  await page.click('[data-seg=diff] button[data-v=hard]');
  await page.click('[data-seg=map] button[data-v=nexus09]');
  await page.click('[data-a=go]');
  // 30s loadout phase: pick a different Q power, then ready up (only human -> starts immediately)
  await page.waitForSelector('[data-a=ready]', { timeout: 30000 });
  const lphase = await page.evaluate(() => [window.riftbreak.driver.state.phase, window.riftbreak.driver.state.loadoutLeft]);
  check('loadout phase with countdown before the match', lphase[0] === 'loadout' && lphase[1] > 20, JSON.stringify(lphase));
  await page.click('[data-pick="q:volt"]');
  await page.screenshot({ path: `${out}/01b-loadout.png` });
  await page.click('[data-a=ready]');
  await page.waitForFunction(() => window.riftbreak?.driver?.state?.phase === 'live', null, { timeout: 30000 });
  check('offline practice match goes live', true);
  const roster = await page.evaluate(() => [...window.riftbreak.driver.state.players.values()].map((p) => ({ name: p.name, team: p.team, bot: p.botControlled })));
  check('2v2 roster: 1 human + 3 bots', roster.length === 4 && roster.filter((r) => !r.bot).length === 1, JSON.stringify(roster));
  // drive the local player: walk forward (spawn faces the enemy side, +Z)
  const pos = () => page.evaluate(() => { const d = window.riftbreak.driver; const p = d.game.get(d.localId); return { x: p.pos.x, z: p.pos.z, t: d.game.time, alive: p.alive }; });
  const p0 = await pos();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(4000);
  await page.keyboard.up('KeyW');
  const p1 = await pos();
  check('local player moves forward with keyboard input', (p1.z - p0.z) > 1 || !p1.alive, `dz=${(p1.z - p0.z).toFixed(2)}m over ${(p1.t - p0.t).toFixed(2)}s sim`);
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(400);
  const volt = await page.evaluate(() => { const d = window.riftbreak.driver; return d.game.get(d.localId).powers.voltCd; });
  check('VOLT cast puts power on cooldown', volt > 0, `cooldown=${volt.toFixed(2)}`);
  await page.keyboard.press('Digit2');
  await page.waitForTimeout(600);
  const sw = await page.evaluate(() => { const d = window.riftbreak.driver; const p = d.game.get(d.localId); return { slot: p.slot, alive: p.alive, w: p.loadout.secondary }; });
  check('key 2 swaps to the secondary (knife)', sw.slot === 1 || !sw.alive, JSON.stringify(sw));
  await page.keyboard.press('Digit1');
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${out}/02-practice-fpv.png` });
  await page.keyboard.down('Tab');
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/03-scoreboard.png` });
  await page.keyboard.up('Tab');
  const fps = await page.evaluate(async () => {
    const t0 = performance.now(); let n = 0;
    await new Promise((r) => { const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); });
    return n / 3;
  });
  // headless SwiftShader renders a full corridor view at ~2-3 fps; this only checks the loop never stalls
  check('renders frames continuously', fps > 1, `${fps.toFixed(1)} fps in headless software GL`);
  const st = await page.evaluate(() => { const g = window.riftbreak.driver.game; return { t: g.time, shots: g.players.reduce((a, p) => a + p.stats.shots, 0), diag: g.diag }; });
  check('bots are fighting (shots fired)', st.shots > 0, JSON.stringify(st));

  // ---- leave, then bot-only spectate
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.riftbreak.togglePause && (window.riftbreak.paused || window.riftbreak.togglePause()));
  await page.waitForSelector('[data-a=leave]');
  await page.click('[data-a=leave]');
  await page.click('[data-a=practice]');
  await page.click('[data-seg=role] button[data-v=spectate]');
  await page.click('[data-seg=size] button[data-v="2"]');
  await page.click('[data-a=go]');
  await page.waitForFunction(() => window.riftbreak?.driver?.state?.phase === 'live', null, { timeout: 30000 });
  const spec = await page.evaluate(() => { const d = window.riftbreak.driver; return { you: d.localId, n: d.state.players.size, bots: [...d.state.players.values()].every((p) => p.botControlled) }; });
  check('bot-only spectate match (4 bots)', spec.you === -1 && spec.n === 4 && spec.bots, JSON.stringify(spec));
  await page.mouse.click(640, 360);
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${out}/04-spectate.png` });

  // ---- the other arenas: spectate a bot match on each and check the renderer switched maps
  for (const [i, id] of ['cryo7', 'helix', 'foundry'].entries()) {
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.riftbreak.paused || window.riftbreak.togglePause());
    await page.waitForSelector('[data-a=leave]');
    await page.click('[data-a=leave]');
    await page.click('[data-a=practice]');
    await page.click('[data-seg=role] button[data-v=spectate]');
    await page.click(`[data-seg=map] button[data-v=${id}]`);
    await page.click('[data-a=go]');
    await page.waitForFunction(() => window.riftbreak?.driver?.state?.phase === 'live', null, { timeout: 30000 });
    const got = await page.evaluate(() => ({ info: window.riftbreak.driver.state.info.mapId, view: window.riftbreak.view.map.id }));
    check(`map ${id}: match and renderer use it`, got.info === id && got.view === id, JSON.stringify(got));
    await page.mouse.click(640, 360);
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${out}/04-map-${i + 1}-${id}.png` });
  }

  // ---- story campaign: mission 1-1 from the campaign screen to the debrief
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.riftbreak.paused || window.riftbreak.togglePause());
  await page.waitForSelector('[data-a=leave]');
  await page.click('[data-a=leave]');
  await page.click('[data-a=story]');
  await page.waitForSelector('[data-mission="1-1"]');
  const locked = await page.evaluate(() => document.querySelector('[data-mission="1-2"]').classList.contains('locked'));
  check('campaign: mission 1-2 locked until 1-1 is cleared', locked);
  await page.screenshot({ path: `${out}/04b-campaign.png` });
  await page.click('[data-mission="1-1"]');
  await page.waitForSelector('[data-a=deploy]');
  await page.screenshot({ path: `${out}/04c-briefing.png` });
  await page.click('[data-a=sload]');
  const storyLock = await page.evaluate(() => ({ ls3: document.querySelector('[data-pick="primary:ls3"]').classList.contains('locked'), vk7: document.querySelector('[data-pick="primary:vk7"]').classList.contains('locked') }));
  check('campaign loadout: LS-3 story-locked, VK-7 available', storyLock.ls3 && !storyLock.vk7, JSON.stringify(storyLock));
  await page.click('[data-a=done]');
  await page.click('[data-a=deploy]');
  await page.waitForSelector('[data-a=ready]', { timeout: 30000 });
  await page.click('[data-a=ready]');
  await page.waitForFunction(() => window.riftbreak?.driver?.state?.phase === 'live', null, { timeout: 30000 });
  const sroster = await page.evaluate(() => { const d = window.riftbreak.driver; return { t0: d.game.players.filter((p) => p.team === 0).length, t1: d.game.players.filter((p) => p.team === 1).length, obj: !!document.querySelector('.objective') }; });
  check('mission 1-1: you vs 2 hostiles with an objective panel', sroster.t0 === 1 && sroster.t1 === 2 && sroster.obj, JSON.stringify(sroster));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/04d-mission.png` });
  // complete the objective quickly: eliminate hostiles as the player (same code path as a real kill)
  await page.evaluate(async () => {
    const d = window.riftbreak.driver;
    for (let i = 0; i < 200 && !d.mission.progress.done; i++) {
      const t = d.game.players.find((p) => p.team === 1 && p.alive);
      if (t) { t.spawnProtect = 0; d.game.damage(t, 999, d.localId, false, 'vk7'); d.mission.step(0); }
      await new Promise((r) => setTimeout(r, 100));
    }
  });
  await page.waitForSelector('[data-a=campaign]', { timeout: 15000 });
  const deb = await page.evaluate(() => ({ text: document.querySelector('.debrief h2')?.textContent, unl: document.querySelector('.unlocked')?.textContent, prog: JSON.parse(localStorage.getItem('rb_profile')).story }));
  check('mission complete debrief unlocks the P4 for the campaign', /COMPLETE/.test(deb.text ?? '') && /P4/.test(deb.unl ?? '') && deb.prog['1-1'] > 0, JSON.stringify(deb));
  await page.screenshot({ path: `${out}/04e-debrief.png` });
  await page.click('[data-a=menu]');

  // ---- accounts: create one (carrying the guest's campaign progress), sign out, wrong password, sign in
  {
    const uname = `e2e_${Math.random().toString(36).slice(2, 8)}`, pass = 'rift-pass-123';
    await page.waitForSelector('#acct [data-a=signup]');
    await page.click('#acct [data-a=signup]');
    await page.fill('input[name=email]', `${uname}@example.com`);
    await page.fill('input[name=username]', uname);
    await page.fill('input[name=password]', pass);
    await page.fill('input[name=confirm]', pass);
    await page.screenshot({ path: `${out}/07-signup.png` });
    await page.click('[data-a=submit]');
    await page.waitForSelector('#acct .acct-h b', { timeout: 15000 });
    const me = await page.evaluate(async () => {
      const r = await fetch('/api/me', { headers: { authorization: `Bearer ${localStorage.getItem('rb_session')}` } });
      return { status: r.status, body: await r.json(), name: window.riftbreak.settings.name };
    });
    check('account created; guest campaign progress saved server-side', me.status === 200 && me.body.user.username === uname && me.body.progress?.story?.['1-1'] >= 1 && me.name === uname, JSON.stringify({ status: me.status, user: me.body.user?.username, story: me.body.progress?.story }));
    await page.screenshot({ path: `${out}/07b-signed-in.png` });
    // spend progress while signed in -> uploaded
    await page.evaluate(() => { window.riftbreak.progress.p.credits += 77; window.riftbreak.progress.save(); });
    await page.waitForFunction(() => window.riftbreak.account.status === 'synced' && !localStorage.getItem('rb_dirty'), null, { timeout: 10000 });
    const credits = await page.evaluate(() => window.riftbreak.progress.p.credits);
    await page.click('#acct [data-a=signout]');
    await page.waitForSelector('#acct [data-a=signin]');
    const guest = await page.evaluate(() => ({ token: localStorage.getItem('rb_session'), credits: window.riftbreak.progress.p.credits }));
    check('sign out restores the guest profile', guest.token === null && guest.credits === credits - 77, JSON.stringify(guest));
    await page.click('#acct [data-a=signin]');
    await page.fill('input[name=login]', uname);
    await page.fill('input[name=password]', 'wrong-password');
    await page.click('[data-a=submit]');
    await page.waitForFunction(() => document.querySelector('#aerr')?.textContent.length > 0, null, { timeout: 10000 });
    const bad = await page.textContent('#aerr');
    check('wrong password rejected', /wrong/i.test(bad), bad);
    await page.fill('input[name=password]', pass);
    await page.click('[data-a=submit]');
    await page.waitForSelector('#acct .acct-h b', { timeout: 15000 });
    const back = await page.evaluate(() => ({ credits: window.riftbreak.progress.p.credits, story: window.riftbreak.progress.p.story['1-1'] }));
    check('sign in (by username) loads the account progress', back.credits === credits && back.story >= 1, JSON.stringify(back));
  }

  // ---- online quick match against the real server (bots fill after FILL_DELAY)
  await page.click('[data-a=quick]');
  await page.click('[data-a=go]');
  await page.waitForSelector('#sbody');
  await page.screenshot({ path: `${out}/05-matchmaking.png` });
  await page.waitForFunction(() => window.riftbreak?.driver?.online && window.riftbreak.driver.state.players.size === 4, null, { timeout: 20000 });
  await page.waitForSelector('[data-a=ready]', { timeout: 20000 });
  await page.waitForFunction(() => window.riftbreak.driver.state.phase === 'loadout', null, { timeout: 10000 });
  check('online: loadout phase before the match', true);
  await page.click('[data-pick="e:mend"]');
  await page.click('[data-a=ready]');
  await page.waitForFunction(() => window.riftbreak.driver.state.phase === 'live', null, { timeout: 20000 });
  const onlL = await page.evaluate(() => { const d = window.riftbreak.driver; return d.state.players.get(d.localId).loadout.e; });
  check('online: server applied the chosen loadout (E = MEND)', onlL === 'mend', onlL);
  const onl = () => page.evaluate(() => { const d = window.riftbreak.driver; const me = d.state.players.get(d.localId); return { humans: [...d.state.players.values()].filter((p) => !p.botControlled).length, bots: [...d.state.players.values()].filter((p) => p.botSlot).length, z: me.pos.z, alive: me.alive, ping: d.state.ping }; });
  const o0 = await onl();
  await page.keyboard.down('KeyW'); await page.waitForTimeout(3000); await page.keyboard.up('KeyW');
  await page.waitForTimeout(1500);
  const o1 = await onl();
  check('online quick match: 1 human + 3 bots filled', o1.humans === 1 && o1.bots === 3, JSON.stringify(o1));
  check('online: server-authoritative movement forward (prediction + reconciliation)', (o1.z - o0.z) > 1 || !o1.alive, `dz=${(o1.z - o0.z).toFixed(2)} ping=${o1.ping}ms`);
  await page.screenshot({ path: `${out}/06-online.png` });

  check('no console / page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
} finally {
  await browser.close();
  killServer();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
