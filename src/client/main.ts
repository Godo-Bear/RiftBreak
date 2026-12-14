import '@fontsource/rajdhani/latin-500.css';
import '@fontsource/rajdhani/latin-600.css';
import '@fontsource/rajdhani/latin-700.css';
import { DIFFICULTY } from '../shared/ai/profiles';
import { TEAM_NAMES } from '../shared/config';
import type { LobbyState } from '../shared/match/lobby';
import type { QueueStatus } from '../shared/match/matchmaker';
import { MAPS, MAP_IDS, MAP_SIZES, mapById, type MapId } from '../shared/map';
import { mapsForSize } from '../shared/match/matchmaker';
import { NavGrid } from '../shared/nav/navgrid';
import type { ServerMsg } from '../shared/net/protocol';
import type { Difficulty } from '../shared/sim/types';
import { World } from '../shared/world/world';
import { Account } from './account';
import { Sfx } from './audio';
import { InputManager } from './input/input';
import { LocalDriver, type PracticeOptions } from './localDriver';
import { NetClient } from './net/client';
import { NetDriver } from './netDriver';
import { SceneView, type Quality } from './render/view';
import type { MatchDriver } from './state';
import { Hud, composition, scoreboardHtml } from './ui/hud';
import { ICONS } from './ui/icons';
import { PASS, PASS_ONLY, PASS_TIERS, Progress, rewardLabel, STORY_ONLY, XP_PER_TIER, type CosmeticKind } from './progress';
import { CHAPTERS, MISSIONS, objectiveText, STORY_DIFFICULTY, type MissionDef, type StoryDifficulty, type UnlockId } from '../shared/story/campaign';
import { missionZone } from '../shared/story/mission';
import { ABILITY_INFO, E_ABILITIES, GEAR, GEAR_IDS, PRIMARY_IDS, Q_ABILITIES, WEAPONS, WEAPON_IDS, canFuse, type Loadout, type WeaponId } from '../shared/loadout';
import { ARMORS, DEFAULT_LOOK, encodeLook, LOOK_KEYS, LOOK_OPTIONS, lookFromSeed, RETICLES, SKINS, type Look } from '../shared/cosmetics';
import { LookPreview } from './ui/lookPreview';
import { preloadWeaponModels } from './render/weaponSlots';
import { MODES, MODE_IDS, type ModeId } from '../shared/modes';

interface Settings { name: string; sensitivity: number; invertY: boolean; quality: Quality; fov: number; volume: number }

const DEFAULTS: Settings = {
  name: `Operator${Math.floor(100 + Math.random() * 900)}`, sensitivity: 1, invertY: false,
  quality: matchMedia('(pointer: coarse)').matches ? 'low' : 'medium', fov: 78, volume: 0.6,
};
function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('rb_settings') ?? '{}') }; } catch { return { ...DEFAULTS }; }
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const DIFFS: Difficulty[] = ['easy', 'normal', 'hard', 'elite'];
/** Display name for a weapon, power, gear or campaign cosmetic id. */
function itemName(id: string): string {
  if (id in WEAPONS) return WEAPONS[id as WeaponId].name;
  if (id in ABILITY_INFO) return ABILITY_INFO[id as keyof typeof ABILITY_INFO].name;
  if (id in GEAR) return GEAR[id as keyof typeof GEAR].name;
  if (id === 'armor:warden') return 'Warden armour';
  if (id === 'skin:relic') return 'Relic weapon skin';
  return id;
}
/** Which mission unlocks an item in the campaign. */
const storyUnlockMission = (id: string) => MISSIONS.find((m) => m.unlocks.includes(id as UnlockId))?.id;

/** Where the menu backdrop is, for the label on the home screen. */
const PLACE_LABEL: Record<string, string> = { ashfall: 'Abandoned city', grove: 'Park & playground', kingsway: 'City high street' };

class App {
  readonly ui = document.getElementById('ui')!;
  readonly canvas = document.getElementById('game') as HTMLCanvasElement;
  settings = loadSettings();
  progress = new Progress();
  account = new Account(this.progress);
  /** The pre-match loadout overlay is open (players are frozen at spawn meanwhile). */
  private loadoutOpen = false;
  private queueMode: ModeId = 'clash';
  /** Mission shown in the briefing screen (and its loadout screen). */
  briefing: MissionDef | null = null;
  private objEl: HTMLElement | null = null;
  view: SceneView;
  private worlds = new Map<string, World>();
  private navs = new Map<string, NavGrid>();
  worldFor(id: string) { const m = mapById(id); let w = this.worlds.get(m.id); if (!w) this.worlds.set(m.id, (w = new World(m))); return w; }
  navFor(id: string) { const m = mapById(id); let n = this.navs.get(m.id); if (!n) this.navs.set(m.id, (n = new NavGrid(this.worldFor(m.id)))); return n; }
  private pracMap: MapId | 'random' = 'random';
  input: InputManager;
  sfx = new Sfx();
  net = new NetClient();
  driver: MatchDriver | null = null;
  hud: Hud | null = null;
  screen: HTMLElement | null = null;
  paused = false;
  practiceOpts: PracticeOptions | null = null;
  private last = performance.now();
  private prevFrame = performance.now();
  private queueStatus: QueueStatus | null = null;
  private lobby: LobbyState | null = null;
  private padPrev: boolean[] = [];
  private touchUi: HTMLElement | undefined;
  private specIdx = -1;
  private resultShown = false;

  constructor() {
    this.view = new SceneView(this.canvas, MAPS[(['ashfall', 'grove', 'kingsway'] as const)[Math.floor(Math.random() * 3)]], this.settings.quality);
    this.view.fov = this.settings.fov;
    void preloadWeaponModels();
    this.input = new InputManager(this.canvas);
    this.input.settings.sensitivity = this.settings.sensitivity;
    this.input.settings.invertY = this.settings.invertY;
    this.input.onPause = () => this.togglePause();
    this.sfx.setVolume(this.settings.volume);
    addEventListener('pointerdown', () => this.sfx.unlock(), { capture: true });
    addEventListener('keydown', () => this.sfx.unlock(), { capture: true });
    this.canvas.addEventListener('click', () => this.cycleSpectate(1));
    this.net.on((m) => this.onServer(m));
    this.net.onClose = () => {
      if (this.driver?.online) { this.endMatch(); this.mainMenu('Connection to server lost.'); }
      else if (this.queueStatus || this.lobby) { this.queueStatus = null; this.lobby = null; this.mainMenu('Connection to server lost.'); }
    };
    this.account.onChange = () => this.refreshAccountCard();
    this.mainMenu();
    void this.account.resume().then(() => { if (this.account.user) this.useAccountName(); if (this.screen?.querySelector('.home2')) this.mainMenu(); });
    requestAnimationFrame(() => this.frame());
    // expose a tiny debug/test surface (used by the automated browser smoke test)
    (window as unknown as { riftbreak: unknown }).riftbreak = this;
  }

  // ------------------------------------------------------------------ screens
  /** Cleanup for the current screen (e.g. the appearance preview's renderer). */
  private screenCleanup: (() => void) | null = null;
  private show(html: string, cls = 'screen'): HTMLElement {
    this.screenCleanup?.(); this.screenCleanup = null;
    this.screen?.remove();
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = html;
    this.ui.appendChild(el);
    this.screen = el;
    const first = el.querySelector<HTMLElement>('.btn:not(:disabled)');
    first?.focus({ preventScroll: true });
    return el;
  }
  private closeScreen() { this.screenCleanup?.(); this.screenCleanup = null; this.screen?.remove(); this.screen = null; }
  private on(sel: string, fn: (e: Event) => void) {
    this.screen?.querySelectorAll(sel).forEach((b) => b.addEventListener('click', (e) => { this.sfx.unlock(); this.sfx.ui(); fn(e); }));
  }
  private seg(name: string, values: (string | number)[], current: string | number, labels?: string[]) {
    return `<div class="seg" data-seg="${name}">${values.map((v, i) => `<button data-v="${v}" class="${String(v) === String(current) ? 'on' : ''}">${labels?.[i] ?? v}</button>`).join('')}</div>`;
  }
  private bindSeg(name: string, fn: (v: string) => void) {
    const s = this.screen?.querySelector(`[data-seg="${name}"]`);
    s?.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      s.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); this.sfx.ui(); fn(b.dataset.v!);
    }));
  }

  mainMenu(err = '') {
    this.input.enabled = false; this.input.unlock();
    const u = this.account.user, pr = this.progress, lo = pr.loadout;
    const done = MISSIONS.filter((m) => pr.cleared(m.id)).length;
    const next = MISSIONS.find((m) => !pr.cleared(m.id) && pr.missionOpen(m));
    const place = PLACE_LABEL[this.view.map.id];
    const chip = (k: string, v: string, cls = '') => `<div class="chip ${cls}"><small>${k}</small><b>${esc(v)}</b></div>`;
    const el = this.show(`<div class="home2">
      <header class="topbar">
        <div class="mark"><span class="logo">RIFT<em>BREAK</em></span><span class="tag">Fuse your powers · Break the rift</span></div>
        <nav class="tabs">
          <button class="btn tab" data-a="loadout">Loadout</button>
          <button class="btn tab" data-a="look">Appearance</button>
          <button class="btn tab" data-a="shop">Shop</button>
          <button class="btn tab" data-a="pass">Rift Pass</button>
        </nav>
        <div class="me">
          <div class="who">${u ? `<b class="callname">${esc(u.username)}</b>` : `<input type="text" id="name" maxlength="16" value="${esc(this.settings.name)}" aria-label="Callsign">`}
            <div class="lvl"><span>TIER ${pr.tier}/${PASS_TIERS}</span><i><em style="width:${Math.round(pr.tierProgress * 100)}%"></em></i></div></div>
          <div class="credits">${pr.p.credits} CR</div>
          <button class="btn acctbtn ${u ? '' : 'guest'}" id="acctbtn" data-a="acctmenu">${this.acctBtnLabel()}</button>
          <button class="btn icon" data-a="settings" aria-label="Settings" title="Settings">&#9881;</button>
        </div>
      </header>
      <section class="play">
        <div class="kicker">Play</div>
        <button class="btn big primary" data-a="quick"><span>Quick Match</span><small>Online · real streets, parks and ruins · bots fill empty slots</small></button>
        <button class="btn big story" data-a="story"><span>Story Campaign</span>
          <small>${next ? `Next: ${esc(next.id)} ${esc(next.title)}` : this.storyProgressLabel()}</small>
          <i class="bar"><em style="width:${Math.round((done / MISSIONS.length) * 100)}%"></em></i><small class="sub">${done}/${MISSIONS.length} missions · ${pr.storyStars} stars · offline</small></button>
        <div class="duo"><button class="btn mid" data-a="practice"><span>Practice</span><small>Offline vs bots</small></button>
          <button class="btn mid" data-a="private"><span>Private Match</span><small>Play with friends</small></button></div>
        <div class="err">${esc(err)}</div>
      </section>
      <section class="operator">
        <canvas id="homecv" aria-label="Your character"></canvas>
        <div class="kit">${chip('Primary', WEAPONS[lo.primary].short)}${chip('Secondary', WEAPONS[lo.secondary].short)}${chip('Q', ABILITY_INFO[lo.q].name, 'q')}${chip('E', ABILITY_INFO[lo.e].name, 'e')}</div>
      </section>
      <footer class="foot">
        <div class="acct" id="acct">${this.accountCard()}</div>
        <div class="where">${place ? `<b>${esc(this.view.map.name)}</b><span>${place}</span>` : ''}</div>
        <button class="btn ghost small" data-a="controls">Controls</button>
      </footer></div>`, 'screen homescreen');
    this.bindAccountCard();
    el.querySelector<HTMLElement>('[data-a=quick]')?.focus({ preventScroll: true });
    const preview = new LookPreview(el.querySelector('#homecv') as HTMLCanvasElement, { stage: false, spin: false, yaw: -0.5 });
    preview.set(0, pr.p.equip.armor, encodeLook(pr.look), pr.p.equip.skin, lo.primary);
    this.screenCleanup = () => preview.dispose();
    const name = this.screen!.querySelector('#name') as HTMLInputElement | null;
    name?.addEventListener('change', () => { this.settings.name = name.value.trim().slice(0, 16) || DEFAULTS.name; this.save(); });
    this.on('[data-a=story]', () => this.campaignScreen());
    this.on('[data-a=quick]', () => this.quickMatchMenu());
    this.on('[data-a=practice]', () => this.practiceMenu());
    this.on('[data-a=private]', () => this.privateMenu());
    this.on('[data-a=settings]', () => this.settingsMenu(() => this.mainMenu()));
    this.on('[data-a=controls]', () => this.controlsMenu(() => this.mainMenu()));
    this.on('[data-a=loadout]', () => this.loadoutScreen('menu'));
    this.on('[data-a=shop]', () => this.shopScreen('skin'));
    this.on('[data-a=look]', () => this.appearanceScreen());
    this.on('[data-a=pass]', () => this.passScreen());
    this.on('[data-a=acctmenu]', () => this.accountMenu());
  }

  // ------------------------------------------------------------------ story campaign
  private storyProgressLabel() {
    const done = MISSIONS.filter((m) => this.progress.cleared(m.id)).length;
    return done === 0 ? 'OFFLINE · 5 CHAPTERS · 25 MISSIONS' : done === MISSIONS.length ? `COMPLETE · ${this.progress.storyStars}/${MISSIONS.length * 3} STARS` : `${done}/${MISSIONS.length} MISSIONS · ${this.progress.storyStars} STARS`;
  }

  campaignScreen(msg = '') {
    const pr = this.progress;
    const stars = (n: number) => `<span class="stars">${'★'.repeat(n)}<i>${'★'.repeat(3 - n)}</i></span>`;
    const chapters = CHAPTERS.map((c) => {
      const ms = MISSIONS.filter((m) => m.chapter === c.n);
      const open = pr.missionOpen(ms[0]);
      return `<div class="chapter ${open ? '' : 'locked'}"><h3>CHAPTER ${c.n} · ${c.title}</h3><div class="note">${open ? esc(c.blurb) : 'Clear the previous chapter to continue the story.'}</div>
        <div class="cards">${ms.map((m) => {
          const ok = pr.missionOpen(m), got = pr.p.story[m.id] ?? 0;
          return `<button class="card mission ${got ? 'on' : ''} ${ok ? '' : 'locked'}" data-mission="${m.id}" ${ok ? '' : 'data-price="LOCKED"'}><b>${m.id} ${esc(m.title)}</b><span>${esc(objectiveText(m.objective))}</span>${got ? stars(got) : ok ? '<span class="new">NEW</span>' : ''}</button>`;
        }).join('')}</div></div>`;
    }).join('');
    const unl = pr.storyUnlocks;
    this.show(`<div class="loadout panel campaign"><div class="head"><h2>Story Campaign <span class="sub">SIGNAL FROM NEXUS-09 · ${pr.storyStars}/${MISSIONS.length * 3} STARS</span></h2><span class="credits">${pr.p.credits} CR</span></div>
      <div class="note">Guns, powers and gear unlock as you clear missions (${unl.size}/22 unlocked). Multiplayer always has everything. Stars: clear the mission · die at most once · finish within par time.</div>
      <div class="row"><label>Difficulty</label>${this.seg('sdiff', Object.keys(STORY_DIFFICULTY), pr.p.storyDiff, Object.values(STORY_DIFFICULTY).map((d) => d.name.toUpperCase()))}</div>
      <div class="note" id="sdesc">${STORY_DIFFICULTY[pr.p.storyDiff].blurb}</div>
      ${chapters}<div class="err">${esc(msg)}</div>
      <button class="btn ghost" data-a="back">Back</button></div>`);
    this.bindSeg('sdiff', (v) => { pr.setStoryDiff(v as StoryDifficulty); (this.screen!.querySelector('#sdesc') as HTMLElement).textContent = STORY_DIFFICULTY[v as StoryDifficulty].blurb; });
    this.screen!.querySelectorAll<HTMLElement>('[data-mission]').forEach((b) => b.addEventListener('click', () => {
      const m = MISSIONS.find((x) => x.id === b.dataset.mission)!;
      if (!pr.missionOpen(m)) { this.sfx.denied(); this.campaignScreen(`Clear mission ${MISSIONS[MISSIONS.indexOf(m) - 1].id} first.`); return; }
      this.sfx.ui(); this.briefingScreen(m);
    }));
    this.on('[data-a=back]', () => this.mainMenu());
  }

  briefingScreen(m: MissionDef) {
    this.previewMap(m.map); // show where the mission is fought behind the briefing
    this.briefing = m;
    const pr = this.progress, l = pr.storyLoadoutFor(m), c = CHAPTERS[m.chapter - 1];
    const lines = m.briefing.map((t) => { const i = t.indexOf(':'); return i > 0 && i < 18 ? `<p><b>${esc(t.slice(0, i))}</b>${esc(t.slice(i))}</p>` : `<p>${esc(t)}</p>`; }).join('');
    const squad = `YOU${m.allies.length ? ` + ${m.allies.length} ALL${m.allies.length === 1 ? 'Y' : 'IES'}` : ''} vs ${m.enemies.length} ${m.enemies.some((e) => e.name) ? `(${m.enemies.filter((e) => e.name).map((e) => esc(e.name!.toUpperCase())).join(', ')})` : 'HOSTILES'}`;
    const rewards = m.unlocks.length ? m.unlocks.map((u) => esc(itemName(u))).join(' · ') : 'Story progress';
    const cleared = pr.cleared(m.id);
    this.show(`<div class="menu single" style="width:min(720px,96vw)"><div class="panel briefing">
      <h2>${m.id} · ${esc(m.title.toUpperCase())} <span class="sub">CHAPTER ${c.n} · ${c.title}</span></h2>
      <div class="note">${esc(m.location)}${m.mode && m.mode !== 'clash' ? ` · ${MODES[m.mode].name.toUpperCase()} RULES` : ''} · ${squad}</div>
      <div class="radio">${lines}</div>
      <div class="obj"><b>OBJECTIVE</b> ${esc(objectiveText(m.objective))}${m.lives ? ` · <b>${m.lives} LIVES</b>` : ''} · time limit ${Math.floor(m.timeLimit / 60)}:${String(m.timeLimit % 60).padStart(2, '0')} · par ${m.par}s</div>
      <div class="note">Loadout: <b style="color:#fff">${WEAPONS[l.primary].short} / ${WEAPONS[l.secondary].short} · ${ABILITY_INFO[l.q].name} · ${ABILITY_INFO[l.e].name} · ${GEAR[l.gear].name}</b>${m.forced ? ' (mission kit applied)' : ''}</div>
      <div class="note">${cleared ? `Best: ${'★'.repeat(pr.p.story[m.id])} · replay reward 25%` : `First clear: <span class="credits">${m.credits} CR</span> · ${m.xp} XP · unlocks <b style="color:#ffd34d">${rewards}</b>`}</div>
      <button class="btn primary" data-a="deploy">Deploy <small>${STORY_DIFFICULTY[pr.p.storyDiff].name.toUpperCase()} DIFFICULTY</small></button>
      <button class="btn" data-a="sload">Loadout</button>
      <button class="btn ghost" data-a="back">Back</button></div></div>`);
    this.on('[data-a=deploy]', () => this.startMission(m));
    this.on('[data-a=sload]', () => this.loadoutScreen('story'));
    this.on('[data-a=back]', () => this.campaignScreen());
  }

  private startMission(m: MissionDef) {
    const o: PracticeOptions = {
      teamSize: 1, difficulty: 'normal', role: 'play', playerName: this.settings.name, mission: m,
      loadout: this.progress.storyLoadoutFor(m), cosmetic: this.progress.cosmeticCode, storyShift: STORY_DIFFICULTY[this.progress.p.storyDiff].shift,
    };
    this.startPractice(o); // not stored as practiceOpts: Practice keeps its own settings
  }

  /** Mission objective panel (top left) - progress, lives and zone state. */
  private updateObjective(d: MatchDriver) {
    const run = d instanceof LocalDriver ? d.mission : null;
    if (!run) { this.objEl?.remove(); this.objEl = null; return; }
    if (!this.objEl) { this.objEl = document.createElement('div'); this.objEl.className = 'objective'; this.ui.appendChild(this.objEl); }
    const p = run.progress, m = run.mission, o = m.objective;
    const val = o.kind === 'survive' || o.kind === 'hold' ? `${Math.floor(p.value)}s / ${p.goal}s` : o.kind === 'arsenal' ? '' : `${p.value} / ${p.goal}`;
    const zone = o.kind === 'hold' ? `<div class="zs ${p.zoneState}">${p.zoneState === 'capturing' ? 'HOLDING ZONE' : p.zoneState === 'contested' ? 'ZONE CONTESTED - CLEAR IT' : 'ENTER THE ZONE (GOLD FENCE)'}</div>` : '';
    const html = `<div class="t">${m.id} ${esc(m.title.toUpperCase())}</div><div>${esc(objectiveText(o))}</div>
      ${o.kind !== 'arsenal' ? `<div class="pb"><i style="width:${Math.round(Math.min(1, p.value / p.goal) * 100)}%"></i></div><div class="v">${val}</div>` : ''}${zone}
      ${p.lives !== null ? `<div class="lives">LIVES ${'◆'.repeat(Math.max(0, p.lives - p.deaths))}<i>${'◆'.repeat(Math.min(p.lives, p.deaths))}</i></div>` : ''}`;
    if (this.objEl.innerHTML !== html) this.objEl.innerHTML = html;
    this.view.zoneState(p.zoneState, performance.now() / 1000);
  }

  /** Show a map behind the menu (dev/screenshot helper). */
  previewMap(id: string) { const m = mapById(id); if (this.view.map !== m) this.view.setMap(m); }

  // ------------------------------------------------------------------ accounts
  private accountCard() {
    const a = this.account, u = a.user;
    if (!u) return `<div class="acct-h">GUEST</div><div class="note">Progress is saved on this device only. Create an account to keep your campaign, credits and Rift Pass on any device.</div>
      <div class="duo"><button class="btn" data-a="signin">Sign In</button><button class="btn primary" data-a="signup">Create Account</button></div>`;
    const st = { synced: ['good', 'Progress saved to your account'], saving: ['warn', 'Saving...'], offline: ['bad', 'Server unreachable - saved on this device, will sync later'], guest: ['', ''] }[a.status];
    return `<div class="acct-h">SIGNED IN <b>${esc(u.username)}</b></div><div class="note">${esc(u.email)}</div>
      <div class="sync ${st[0]}"><i></i>${st[1]}</div>
      <div class="duo"><button class="btn ghost" data-a="signout">Sign Out</button></div>`;
  }
  private bindAccountCard() {
    this.on('#acct [data-a=signin]', () => this.accountScreen('login'));
    this.on('#acct [data-a=signup]', () => this.accountScreen('register'));
    this.on('#acct [data-a=signout]', async () => { await this.account.logout(); this.mainMenu(); });
  }
  private acctBtnLabel() { const u = this.account.user; return u ? `<span>Account</span>` : `<span>Sign In</span>`; }
  /** Account screen opened from the top bar: sign in / create account, or (signed in) status and sign out. */
  accountMenu() {
    const u = this.account.user;
    if (!u) { this.accountScreen('login'); return; }
    this.show(`<div class="menu single"><div class="panel"><h2>Account <span class="sub">RIFTBREAK ID</span></h2>
      <div class="acct" id="acct">${this.accountCard()}</div>
      <button class="btn ghost" data-a="back">Back</button></div></div>`);
    this.bindAccountCard();
    this.on('[data-a=back]', () => this.mainMenu());
  }
  private refreshAccountCard() {
    const b = this.screen?.querySelector('#acctbtn');
    if (b) { b.innerHTML = this.acctBtnLabel(); b.classList.toggle('guest', !this.account.user); }
    const el = this.screen?.querySelector('#acct');
    if (el) { el.innerHTML = this.accountCard(); this.bindAccountCard(); }
  }
  private useAccountName() {
    if (!this.account.user) return;
    this.settings.name = this.account.user.username; this.save();
  }

  accountScreen(mode: 'login' | 'register', err = '') {
    const reg = mode === 'register';
    this.show(`<div class="menu single"><div class="panel"><h2>${reg ? 'Create Account' : 'Sign In'} <span class="sub">RIFTBREAK ID</span></h2>
      <form class="acct-form" autocomplete="on">
        ${reg ? `<label>Email<input type="email" name="email" autocomplete="email" maxlength="254" required></label>
        <label>Username <small>3-16 letters, numbers, _ or - · also your callsign</small><input type="text" name="username" autocomplete="username" minlength="3" maxlength="16" pattern="[A-Za-z0-9_\\-]+" required></label>
        <label>Password <small>at least 8 characters</small><input type="password" name="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
        <label>Confirm password<input type="password" name="confirm" autocomplete="new-password" minlength="8" maxlength="128" required></label>`
        : `<label>Email or username<input type="text" name="login" autocomplete="username" maxlength="254" required></label>
        <label>Password<input type="password" name="password" autocomplete="current-password" maxlength="128" required></label>`}
        <div class="err" id="aerr">${esc(err)}</div>
        <button class="btn primary" type="submit" data-a="submit">${reg ? 'Create Account' : 'Sign In'}</button>
      </form>
      <div class="note">${reg ? (this.progress.isFresh ? 'Your account starts fresh.' : 'Your progress on this device (campaign, credits, Rift Pass, cosmetics) moves into the new account.') + ' Email is used to sign in; no emails are sent, so there is no email verification or password reset yet - keep your password safe.'
        : 'Signing in loads the progress saved to your account. Your guest progress on this device is kept and comes back when you sign out.'}</div>
      <button class="btn ghost" data-a="swap">${reg ? 'Already have an account? Sign in' : 'New here? Create an account'}</button>
      <button class="btn ghost" data-a="back">Back</button></div></div>`);
    const form = this.screen!.querySelector('form') as HTMLFormElement;
    (form.querySelector('input') as HTMLInputElement).focus();
    const errEl = this.screen!.querySelector('#aerr') as HTMLElement;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(form), v = (k: string) => String(f.get(k) ?? '');
      if (reg && v('password') !== v('confirm')) { errEl.textContent = 'Passwords do not match'; return; }
      const btn = form.querySelector('[data-a=submit]') as HTMLButtonElement;
      btn.disabled = true; errEl.textContent = ''; btn.textContent = reg ? 'Creating...' : 'Signing in...';
      const res = reg ? await this.account.register(v('email').trim(), v('username').trim(), v('password')) : await this.account.login(v('login').trim(), v('password'));
      if (res) { btn.disabled = false; btn.textContent = reg ? 'Create Account' : 'Sign In'; errEl.textContent = res; return; }
      this.useAccountName();
      this.mainMenu();
    });
    this.on('[data-a=swap]', () => this.accountScreen(reg ? 'login' : 'register'));
    this.on('[data-a=back]', () => this.mainMenu());
  }

  practiceMenu() {
    const o: PracticeOptions = this.practiceOpts ?? { teamSize: 2, difficulty: 'normal', role: 'play', playerName: this.settings.name, mode: 'clash' };
    this.show(`<div class="menu single"><div class="panel"><h2>Practice vs Bots <span class="sub">OFFLINE</span></h2>
      <div class="row"><label>Game mode</label>${this.modeSeg(o.mode ?? 'clash')}</div><div class="note" id="mdesc">${MODES[o.mode ?? 'clash'].desc}</div>
      <div class="row"><label>Team size</label>${this.seg('size', [2, 3, 4, 5], o.teamSize, ['2v2', '3v3', '4v4', '5v5'])}</div>
      <div class="row"><label>Map</label>${this.mapSeg(this.pracMap)}</div><div class="note" id="mapdesc">${this.mapDesc(this.pracMap)}</div>
      <div class="row"><label>Bot difficulty</label>${this.seg('diff', DIFFS, o.difficulty, DIFFS.map((d) => DIFFICULTY[d].label))}</div>
      <div class="row"><label>Role</label>${this.seg('role', ['play', 'spectate'], o.role, ['PLAY', 'SPECTATE BOTS'])}</div>
      <div class="note" id="pcomp"></div>
      <div class="note">Bots use the same weapons, health, ammo, cooldowns and rules as you. Difficulty changes reaction time, accuracy, awareness and tactics - never damage or health.</div>
      <button class="btn primary" data-a="go">Deploy</button><button class="btn ghost" data-a="back">Back</button></div></div>`);
    const upd = () => {
      const humans = o.role === 'play' ? 1 : 0;
      (this.screen!.querySelector('#pcomp') as HTMLElement).innerHTML = `Team composition: <b class="t0">${TEAM_NAMES[0]}</b> ${humans ? 'YOU + ' : ''}${o.teamSize - humans} BOT${o.teamSize - humans === 1 ? '' : 'S'} &nbsp;vs&nbsp; <b class="t1">${TEAM_NAMES[1]}</b> ${o.teamSize} BOTS`;
    };
    upd();
    this.bindSeg('size', (v) => { o.teamSize = Number(v); upd(); });
    this.bindSeg('map', (v) => { this.pracMap = v as MapId | 'random'; (this.screen!.querySelector('#mapdesc') as HTMLElement).textContent = this.mapDesc(this.pracMap); });
    this.bindMode((m) => { o.mode = m; });
    this.bindSeg('diff', (v) => { o.difficulty = v as Difficulty; });
    this.bindSeg('role', (v) => { o.role = v as 'play' | 'spectate'; upd(); });
    this.on('[data-a=back]', () => this.mainMenu());
    this.on('[data-a=go]', () => {
      o.playerName = this.settings.name; o.loadout = this.progress.loadout; o.cosmetic = this.progress.cosmeticCode;
      this.practiceOpts = o; this.startPractice(o);
    });
  }

  private startPractice(o: PracticeOptions) {
    // missions name their arena; practice uses the menu choice (random picks one that suits the team size)
    const pool = mapsForSize(o.teamSize);
    const id: MapId = o.mission ? mapById(o.mission.map).id as MapId : this.pracMap === 'random' ? pool[Math.floor(Math.random() * pool.length)] : this.pracMap;
    this.show(`<div class="menu single"><div class="panel"><h2>Loading ${esc(MAPS[id].name)}</h2><div class="note">${esc(MAPS[id].description)}<br>Generating navigation data...</div></div></div>`);
    setTimeout(() => this.beginMatch(new LocalDriver({ ...o, map: id }, this.navFor(id))), 30);
  }

  private mapSeg(current: string) { return this.seg('map', ['random', ...MAP_IDS], current, ['RANDOM', ...MAP_IDS.map((m) => MAPS[m].name)]); }
  private mapDesc(id: string) { return id === 'random' ? 'A random real-world location each match (city, park or street).' : `${MAPS[id as MapId].description} Best for ${MAP_SIZES[id as MapId]}.`; }

  async ensureOnline(): Promise<boolean> {
    if (this.net.connected) return true;
    try { await this.net.connect(this.settings.name); return true; }
    catch (e) { this.mainMenu(`Online play unavailable: ${(e as Error).message}. Practice vs Bots works offline.`); return false; }
  }

  quickMatchMenu() {
    let size = 2;
    this.show(`<div class="menu single"><div class="panel"><h2>Quick Match <span class="sub">ONLINE</span></h2>
      <div class="row"><label>Game mode</label>${this.modeSeg(this.queueMode)}</div><div class="note" id="mdesc">${MODES[this.queueMode].desc}</div>
      <div class="row"><label>Team size</label>${this.seg('size', [2, 3, 4, 5], size, ['2v2', '3v3', '4v4', '5v5'])}</div>
      <div class="note">Real players are matched first. If not enough operators are online, empty slots are filled with bots so you never wait long. Maps rotate between ASHFALL JUNCTION (abandoned city), GROVE PARK (park and playground) and KINGSWAY (city high street).</div>
      <button class="btn primary" data-a="go">Find Match</button><button class="btn ghost" data-a="back">Back</button></div></div>`);
    this.bindSeg('size', (v) => { size = Number(v); });
    this.bindMode((m) => { this.queueMode = m; });
    this.on('[data-a=back]', () => this.mainMenu());
    this.on('[data-a=go]', async () => {
      if (!(await this.ensureOnline())) return;
      this.net.send({ t: 'queue', teamSize: size, mode: this.queueMode });
      this.searchingScreen();
    });
  }

  private searchingScreen() {
    const s = this.queueStatus;
    const body = s ? `<div class="row"><span class="status-pulse"></span><b>SEARCHING FOR OPERATORS</b></div>
      <div class="note">${s.teamSize}v${s.teamSize} ${(MODES[s.mode] ?? MODES.clash).name} · Humans found: <b>${s.humansFound}/${s.needed}</b> · ${Math.floor(s.elapsed)}s</div>
      <div class="note">${s.fillIn > 0 ? `Filling remaining slots with bots in <b>${Math.ceil(s.fillIn)}s</b>` : 'Filling remaining slots with bots...'}</div>`
      : `<div class="row"><span class="status-pulse"></span><b>CONNECTING TO MATCHMAKING</b></div>`;
    if (this.screen?.dataset.kind === 'search') { (this.screen.querySelector('#sbody') as HTMLElement).innerHTML = body; return; }
    const el = this.show(`<div class="menu single"><div class="panel"><h2>Matchmaking</h2><div id="sbody">${body}</div><button class="btn ghost" data-a="cancel">Cancel</button></div></div>`);
    el.dataset.kind = 'search';
    this.on('[data-a=cancel]', () => { this.net.send({ t: 'cancelQueue' }); this.queueStatus = null; this.mainMenu(); });
  }

  privateMenu() {
    let size = 2, diff: Difficulty = 'normal';
    this.show(`<div class="menu single"><div class="panel"><h2>Private Match</h2>
      <div class="row"><label>Team size</label>${this.seg('size', [1, 2, 3, 4, 5], size, ['1v1', '2v2', '3v3', '4v4', '5v5'])}</div>
      <div class="row"><label>Bot difficulty</label>${this.seg('diff', DIFFS, diff, DIFFS.map((d) => DIFFICULTY[d].label))}</div>
      <div class="note">The host picks the game mode inside the lobby.</div>
      <button class="btn primary" data-a="create">Create Lobby</button>
      <div class="row"><label>Lobby code</label><input type="text" id="code" maxlength="5" style="width:120px;text-transform:uppercase"><button class="btn" style="width:auto" data-a="join">Join</button></div>
      <button class="btn ghost" data-a="back">Back</button></div></div>`);
    this.bindSeg('size', (v) => { size = Number(v); });
    this.bindSeg('diff', (v) => { diff = v as Difficulty; });
    this.on('[data-a=back]', () => this.mainMenu());
    this.on('[data-a=create]', async () => { if (await this.ensureOnline()) this.net.send({ t: 'createLobby', teamSize: size, botDifficulty: diff }); });
    this.on('[data-a=join]', async () => {
      const code = (this.screen!.querySelector('#code') as HTMLInputElement).value.trim().toUpperCase();
      if (code && (await this.ensureOnline())) this.net.send({ t: 'joinLobby', code });
    });
  }

  private lobbyScreen(l: LobbyState, err = '') {
    const host = l.host === this.net.clientId;
    const me = l.members.find((m) => m.clientId === this.net.clientId);
    const players = l.members.filter((m) => m.role !== 'spectator');
    const bots = l.fillBots ? l.teamSize * 2 - players.length : 0;
    const teamRows = (t: 0 | 1) => {
      const ms = l.members.filter((m) => m.role === t);
      const rows = ms.map((m) => `<tr><td>${esc(m.name)}<span class="badge human">HUMAN</span>${m.clientId === l.host ? '<span class="badge you">HOST</span>' : ''}</td></tr>`);
      for (let i = ms.length; i < l.teamSize; i++) rows.push(`<tr><td class="note">${l.fillBots ? `Bot · ${l.botDifficulty.toUpperCase()}<span class="badge bot">BOT</span>` : 'Empty slot'}</td></tr>`);
      return rows.join('');
    };
    this.show(`<div class="menu single"><div class="panel"><h2>Private Lobby <span class="sub">CODE <b style="color:#fff;font-size:18px">${l.code}</b></span></h2>
      <div class="row"><label>Game mode</label>${host ? this.modeSeg(l.mode ?? 'clash') : `<b>${(MODES[l.mode] ?? MODES.clash).name}</b>`}</div>
      <div class="row"><label>Team size</label>${host ? this.seg('size', [1, 2, 3, 4, 5], l.teamSize, ['1v1', '2v2', '3v3', '4v4', '5v5']) : `<b>${l.teamSize}v${l.teamSize}</b>`}</div>
      <div class="row"><label>Map</label>${host ? this.mapSeg(l.map ?? 'random') : `<b>${l.map && l.map !== 'random' ? esc(MAPS[l.map].name) : 'RANDOM'}</b>`}</div>
      <div class="row"><label>Bot difficulty</label>${host ? this.seg('diff', DIFFS, l.botDifficulty, DIFFS.map((d) => DIFFICULTY[d].label)) : `<b>${l.botDifficulty.toUpperCase()}</b>`}</div>
      <div class="row"><label>Fill with bots</label>${host ? this.seg('fill', ['1', '0'], l.fillBots ? '1' : '0', ['ON', 'OFF']) : `<b>${l.fillBots ? 'ON' : 'OFF'}</b>`}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px"><table class="roster"><tr><td class="t0"><b>${TEAM_NAMES[0]}</b></td></tr>${teamRows(0)}</table><table class="roster"><tr><td class="t1"><b>${TEAM_NAMES[1]}</b></td></tr>${teamRows(1)}</table></div>
      <div class="note">Spectators: ${l.members.filter((m) => m.role === 'spectator').map((m) => esc(m.name)).join(', ') || 'none'} · Match will contain <b>${players.length}</b> human${players.length === 1 ? '' : 's'} and <b>${bots}</b> bot${bots === 1 ? '' : 's'}${players.length === 0 ? ' (bot-only match)' : ''}.</div>
      <div class="row">${this.seg('role', ['0', '1', 'spectator'], String(me?.role ?? 0), [`JOIN ${TEAM_NAMES[0]}`, `JOIN ${TEAM_NAMES[1]}`, 'SPECTATE'])}</div>
      ${host ? '<button class="btn primary" data-a="start">Start Match</button>' : '<div class="note">Waiting for the host to start...</div>'}
      <button class="btn ghost" data-a="leave">Leave Lobby</button><div class="err">${esc(err)}</div></div></div>`);
    this.bindSeg('size', (v) => this.net.send({ t: 'lobbyConfig', teamSize: Number(v) }));
    this.bindMode((m) => this.net.send({ t: 'lobbyConfig', mode: m }));
    this.bindSeg('diff', (v) => this.net.send({ t: 'lobbyConfig', botDifficulty: v as Difficulty }));
    this.bindSeg('map', (v) => this.net.send({ t: 'lobbyConfig', map: v }));
    this.bindSeg('fill', (v) => this.net.send({ t: 'lobbyConfig', fillBots: v === '1' }));
    this.bindSeg('role', (v) => this.net.send({ t: 'lobbyRole', role: v === 'spectator' ? 'spectator' : (Number(v) as 0 | 1) }));
    this.on('[data-a=start]', () => this.net.send({ t: 'startLobby' }));
    this.on('[data-a=leave]', () => { this.net.send({ t: 'leaveLobby' }); this.lobby = null; this.mainMenu(); });
  }

  // ------------------------------------------------------------------ modes
  private modeSeg(current: ModeId) { return this.seg('mode', MODE_IDS, current, MODE_IDS.map((m) => MODES[m].name)); }
  private bindMode(fn: (m: ModeId) => void) {
    this.bindSeg('mode', (v) => {
      const d = this.screen?.querySelector('#mdesc'); if (d) d.textContent = MODES[v as ModeId].desc;
      fn(v as ModeId);
    });
  }

  // ------------------------------------------------------------------ loadout
  /** The campaign mission the loadout screen is for: the briefing's mission or the running story match. */
  private storyMission(ctx: string): MissionDef | null {
    if (ctx === 'story') return this.briefing;
    return this.driver instanceof LocalDriver ? this.driver.mission?.mission ?? null : null;
  }

  /**
   * Choose primary + secondary weapons, Q and E powers and gear.
   * 'match' = the pre-match countdown overlay, 'pause' = change for the next respawn, 'menu' = saved default,
   * 'story' = campaign loadout from a mission briefing.
   * Multiplayer and practice offer everything; the campaign only offers what the story has unlocked,
   * and a mission can fix parts of the loadout.
   */
  loadoutScreen(ctx: 'menu' | 'pause' | 'match' | 'story', focus?: WeaponId, msg = '') {
    const pr = this.progress;
    const mission = this.storyMission(ctx);
    const unlocks = mission ? pr.storyUnlocks : null;
    const l: Loadout = mission ? pr.storyLoadoutFor(mission) : pr.loadout;
    focus ??= l.primary;
    const d = this.driver;
    const arsenal = (mission?.mode ?? d?.state.info.cfg.mode) === 'arsenal';
    // why an option cannot be picked right now ('' = available)
    const lockOf = (slot: keyof Loadout, id: string): string => {
      if (mission?.forced?.[slot] && mission.forced[slot] !== id) return 'MISSION KIT';
      if (unlocks && !unlocks.has(id as UnlockId)) return 'STORY LOCKED';
      return '';
    };
    const card = (slot: keyof Loadout, id: string, title: string, sub: string) => {
      const lock = lockOf(slot, id);
      return `<button class="card ${l[slot] === id ? 'on' : ''} ${lock ? 'locked' : ''}" data-pick="${slot}:${id}" ${lock ? `data-price="${lock}"` : ''}><b>${title}</b><span>${sub}</span></button>`;
    };
    const wcard = (slot: 'primary' | 'secondary', w: WeaponId) => card(slot, w, WEAPONS[w].short, WEAPONS[w].role);
    const W = WEAPONS[focus];
    const bar = (label: string, v: number) => `<span>${label}</span><div class="bar"><i style="width:${Math.round(Math.max(0.04, Math.min(1, v)) * 100)}%"></i></div>`;
    const detail = `<h3>${esc(W.name.toUpperCase())}</h3><div class="note">${esc(W.role)}${W.burst > 1 ? ` · ${W.burst}-round burst` : ''}${W.pellets > 1 ? ` · ${W.pellets} pellets` : ''}${W.semiAuto && W.burst === 1 && !W.melee ? ' · semi-auto' : ''}</div>
      <div class="stat" style="margin:8px 0">${bar('DAMAGE', (W.damage * W.pellets) / 100)}${bar('FIRE RATE', W.melee ? 0.15 : (W.burst > 1 ? W.burst / W.fireInterval : 1 / W.fireInterval) / 15)}${bar('RANGE', W.melee ? 0.03 : W.falloffEnd / 100)}${bar('MOBILITY', (W.moveMul - 0.8) / 0.32)}${bar('MAGAZINE', W.melee ? 0 : W.magSize / 70)}${bar('ZOOM', (W.adsZoom - 1) / 2)}</div>`;
    const fuse = canFuse(l) ? '<span style="color:#ffd34d">STORM WELL available (VOLT + GRAVITY)</span>' : 'STORM WELL fusion needs VOLT + GRAVITY';
    const matchHead = ctx === 'match' ? `<div><span class="loadout-timer timer" id="ltimer"></span></div>` : '';
    const sub = mission ? `CAMPAIGN · ${unlocks!.size - 5 > 0 ? `${unlocks!.size - 5} ITEMS UNLOCKED BY THE STORY` : 'THE STORY UNLOCKS MORE'}` : ctx === 'match' ? 'CHOOSE BEFORE THE MATCH STARTS · EVERYTHING AVAILABLE' : ctx === 'pause' ? 'APPLIES AT YOUR NEXT RESPAWN' : 'MULTIPLAYER · EVERY WEAPON AND POWER AVAILABLE';
    const el = this.show(`<div class="loadout panel">
      <div class="head"><h2>Loadout <span class="sub">${sub}</span></h2>${matchHead}</div>
      ${arsenal ? '<div class="note" style="color:#ffd34d">ARSENAL RUN: the weapon ladder decides your gun. Your powers and gear still apply.</div>' : ''}
      ${mission?.forced ? `<div class="note" style="color:#ffd34d">MISSION KIT: ${Object.entries(mission.forced).map(([k, v]) => `${k.toUpperCase()} = ${esc(itemName(v as string))}`).join(' · ')}</div>` : ''}
      <div class="cols"><div>
        <h3>PRIMARY</h3><div class="cards">${PRIMARY_IDS.map((w) => wcard('primary', w)).join('')}</div>
        <h3>SECONDARY</h3><div class="cards">${WEAPON_IDS.filter((w) => w !== l.primary).map((w) => wcard('secondary', w)).join('')}</div>
        <h3>Q POWER</h3><div class="cards">${Q_ABILITIES.map((a) => card('q', a, ABILITY_INFO[a].name, ABILITY_INFO[a].desc)).join('')}</div>
        <h3>E POWER</h3><div class="cards">${E_ABILITIES.map((a) => card('e', a, ABILITY_INFO[a].name, ABILITY_INFO[a].desc)).join('')}</div>
        <h3>GEAR</h3><div class="cards">${GEAR_IDS.map((g) => card('gear', g, GEAR[g].name, GEAR[g].desc)).join('')}</div>
      </div><div>
        ${detail}
        <div class="note" style="margin-top:10px">${ICONS[l.q].replace('<svg', '<svg width="18" height="18" style="vertical-align:middle;color:#7fe3ff"')} ${ABILITY_INFO[l.q].name} &nbsp; ${ICONS[l.e].replace('<svg', '<svg width="18" height="18" style="vertical-align:middle;color:#c58bff"')} ${ABILITY_INFO[l.e].name}<br>${fuse}</div>
        <div class="err">${esc(msg)}</div>
        ${ctx === 'match' ? `<button class="btn primary" data-a="ready">Ready <small>START WHEN EVERYONE IS READY</small></button><div class="ready-list" id="lready"></div>` : `<button class="btn primary" data-a="done">Done</button>`}
      </div></div></div>`, ctx === 'menu' || ctx === 'story' ? 'screen' : 'screen clear');
    el.dataset.kind = ctx === 'match' ? 'loadout' : 'loadout-edit';
    this.screen!.querySelectorAll<HTMLElement>('[data-pick]').forEach((b) => b.addEventListener('click', () => {
      const [slot, id] = b.dataset.pick!.split(':') as [keyof Loadout, string];
      const lock = lockOf(slot, id);
      if (lock) {
        this.sfx.denied();
        const why = lock === 'MISSION KIT' ? 'This mission fixes that slot' : `${itemName(id)} unlocks in the story campaign${storyUnlockMission(id) ? ` (mission ${storyUnlockMission(id)})` : ''}. It is always available in multiplayer.`;
        this.loadoutScreen(ctx, slot === 'primary' || slot === 'secondary' ? id as WeaponId : focus, why);
        return;
      }
      this.sfx.ui();
      (l as unknown as Record<string, string>)[slot] = id;
      if (slot === 'primary' && l.secondary === id) l.secondary = 'knife';
      if (slot === 'primary' || slot === 'secondary') focus = id as WeaponId;
      this.applyLoadout(l, !!mission);
      this.loadoutScreen(ctx, focus);
    }));
    this.on('[data-a=done]', () => {
      if (ctx === 'menu') this.mainMenu(); else if (ctx === 'story') this.briefingScreen(this.briefing!); else { this.paused = false; this.togglePause(); }
    });
    this.on('[data-a=ready]', () => {
      this.driver?.setReady(true);
      this.closeLoadoutOverlay();
    });
    if (ctx === 'match') this.updateLoadoutOverlay();
  }

  private applyLoadout(l: Loadout, story = false) {
    if (story) this.progress.setStoryLoadout(l); else this.progress.setLoadout(l);
    if (this.driver && this.driver.localId >= 0) this.driver.setLoadout(this.currentLoadout(), this.progress.cosmeticCode);
  }

  /** The loadout to send to the running match (campaign rules in a story mission). */
  private currentLoadout(): Loadout {
    const m = this.driver instanceof LocalDriver ? this.driver.mission?.mission : undefined;
    return m ? this.progress.storyLoadoutFor(m) : this.progress.loadout;
  }

  private openLoadoutOverlay() {
    this.loadoutOpen = true;
    this.input.unlock();
    this.loadoutScreen('match');
  }

  private closeLoadoutOverlay() {
    if (!this.loadoutOpen) return;
    this.loadoutOpen = false;
    this.closeScreen();
    if (this.driver && this.driver.localId >= 0) this.input.lock();
  }

  private updateLoadoutOverlay() {
    const d = this.driver;
    if (!d || this.screen?.dataset.kind !== 'loadout') return;
    const t = this.screen.querySelector('#ltimer'), r = this.screen.querySelector('#lready');
    if (t) t.textContent = `0:${String(Math.max(0, Math.ceil(d.state.loadoutLeft))).padStart(2, '0')}`;
    if (r) {
      const humans = [...d.state.players.values()].filter((p) => !p.botControlled);
      r.textContent = `${humans.filter((p) => p.ready).length}/${humans.length} human operator${humans.length === 1 ? '' : 's'} ready · bots are always ready`;
    }
  }

  // ------------------------------------------------------------------ shop / pass
  shopScreen(tab: CosmeticKind, msg = '') {
    const pr = this.progress;
    const tabs: [CosmeticKind, string][] = [['skin', 'WEAPON SKINS'], ['armor', 'ARMOUR'], ['reticle', 'RETICLES']];
    let items = '';
    {
      const cat = tab === 'skin' ? SKINS : tab === 'armor' ? ARMORS : RETICLES;
      items = cat.map((c, i) => {
        const own = pr.owns(tab, c.id), eq = pr.p.equip[tab] === i, pass = PASS_ONLY.has(`${tab}:${c.id}`), story = STORY_ONLY.has(`${tab}:${c.id}`);
        const col = tab === 'reticle' ? (c as typeof RETICLES[number]).color : `#${(((c as typeof SKINS[number]).body ?? (c as typeof ARMORS[number]).armor) >>> 0 & 0xffffff).toString(16).padStart(6, '0')}`;
        const sw = tab === 'armor' && (c as typeof ARMORS[number]).armor < 0 ? '' : `<i class="swatch" style="background:${col}"></i>`;
        const action = eq ? '<span>EQUIPPED</span>' : own ? `<button class="btn" data-equip="${tab}:${c.id}">Equip</button>` : pass ? '<span>RIFT PASS REWARD</span>' : story ? '<span>STORY CAMPAIGN REWARD</span>' : `<button class="btn" data-buy="${tab}:${c.id}">Buy · ${c.price} CR</button>`;
        return `<div class="card ${eq ? 'on' : ''}"><b>${sw}${c.name}</b>${action}</div>`;
      }).join('');
    }
    this.show(`<div class="loadout panel"><div class="head"><h2>Shop <span class="sub">CREDITS ARE EARNED BY PLAYING · NO REAL MONEY</span></h2><span class="credits">${pr.p.credits} CR</span></div>
      <div class="row">${this.seg('tab', tabs.map((t) => t[0]), tab, tabs.map((t) => t[1]))}</div>
      <div class="note">Cosmetics are visual only. Other players see your weapon skin and armour online; reticles are only visible to you. Weapons are not sold: every gun is available in multiplayer, and the story campaign unlocks them as you progress.</div>
      <div class="cards" style="margin-top:10px">${items}</div><div class="err">${esc(msg)}</div>
      <button class="btn ghost" data-a="back">Back</button></div>`);
    this.bindSeg('tab', (v) => this.shopScreen(v as CosmeticKind));
    this.screen!.querySelectorAll<HTMLElement>('[data-buy]').forEach((b) => b.addEventListener('click', () => {
      const [k, id] = b.dataset.buy!.split(':') as [CosmeticKind, string];
      const err = pr.buy(k, id);
      if (err) this.sfx.denied(); else { this.sfx.ui(); pr.equipCosmetic(k, id); }
      this.shopScreen(tab, err ?? 'Purchased');
    }));
    this.screen!.querySelectorAll<HTMLElement>('[data-equip]').forEach((b) => b.addEventListener('click', () => {
      const [k, id] = b.dataset.equip!.split(':') as [CosmeticKind, string];
      pr.equipCosmetic(k, id); this.sfx.ui(); this.shopScreen(tab);
    }));
    this.on('[data-a=back]', () => this.mainMenu());
  }

  /** Operator appearance: every option is free. Saved to the profile (and the account, when signed in). */
  appearanceScreen() {
    const pr = this.progress;
    const look = { ...pr.look };
    let team = 0;
    const NAMES: Record<keyof Look, string> = { build: 'Build', skinTone: 'Skin Tone', hair: 'Hair', hairColor: 'Hair Colour', top: 'Top', topColor: 'Top Colour', pants: 'Trousers', headgear: 'Headgear', face: 'Face' };
    const swatch = (k: keyof Look) => { const c = LOOK_OPTIONS[k][look[k]].color; return c === undefined ? '' : `<i class="swatch" style="background:#${c.toString(16).padStart(6, '0')}"></i>`; };
    const rows = LOOK_KEYS.map((k) => `<div class="lrow"><label>${NAMES[k]}</label><button class="btn arrow" data-k="${k}" data-d="-1" aria-label="Previous ${NAMES[k]}">&lsaquo;</button><b id="lv-${k}">${swatch(k)}${esc(LOOK_OPTIONS[k][look[k]].name)}</b><button class="btn arrow" data-k="${k}" data-d="1" aria-label="Next ${NAMES[k]}">&rsaquo;</button></div>`).join('');
    const el = this.show(`<div class="loadout panel"><div class="head"><h2>Appearance <span class="sub">FREE · EVERYONE SEES IT ONLINE</span></h2></div>
      <div class="look"><div class="look-view"><canvas id="lookcv"></canvas><div class="row">${this.seg('lteam', [0, 1], 0, ['VANGUARD', 'SPECTRE'])}</div></div>
      <div class="look-opts">${rows}</div></div>
      <div class="note">Your team is always shown by the glowing armband and patch, whatever you wear. Armour sets from the Shop recolour vests, plates, helmets and knee pads.</div>
      <div class="trio"><button class="btn ghost" data-a="rand">Randomise</button><button class="btn ghost" data-a="reset">Reset</button><button class="btn primary" data-a="done">Done</button></div></div>`);
    const preview = new LookPreview(el.querySelector('#lookcv') as HTMLCanvasElement);
    this.screenCleanup = () => preview.dispose();
    const refresh = () => {
      for (const k of LOOK_KEYS) (el.querySelector(`#lv-${k}`) as HTMLElement).innerHTML = `${swatch(k)}${esc(LOOK_OPTIONS[k][look[k]].name)}`;
      preview.set(team, pr.p.equip.armor, encodeLook(look), pr.p.equip.skin);
      pr.setLook(look);
    };
    refresh();
    el.querySelectorAll<HTMLElement>('[data-k]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.k as keyof Look, n = LOOK_OPTIONS[k].length;
      look[k] = (look[k] + Number(b.dataset.d) + n) % n;
      this.sfx.ui(); refresh();
    }));
    this.bindSeg('lteam', (v) => { team = Number(v); refresh(); });
    this.on('[data-a=rand]', () => { Object.assign(look, lookFromSeed(Math.floor(Math.random() * 1e9))); refresh(); });
    this.on('[data-a=reset]', () => { Object.assign(look, DEFAULT_LOOK); refresh(); });
    this.on('[data-a=done]', () => this.mainMenu());
  }

  passScreen() {
    const pr = this.progress;
    pr.claimEarned();
    const tier = pr.tier;
    this.show(`<div class="loadout panel"><div class="head"><h2>Rift Pass <span class="sub">SEASON 1 · FREE FOR EVERYONE</span></h2><span class="credits">${pr.p.credits} CR</span></div>
      <div class="note">Tier <b style="color:#fff">${tier}/${PASS_TIERS}</b> · ${pr.p.xp} XP · ${tier >= PASS_TIERS ? 'Pass complete' : `${Math.round((1 - pr.tierProgress) * XP_PER_TIER)} XP to the next tier`}. Earn XP from every match (more for kills, assists and wins); rewards unlock automatically.</div>
      <div class="xpbar"><i style="width:${Math.round(pr.tierProgress * 100)}%"></i></div>
      <div class="tiers">${PASS.map((r, i) => `<div class="tier ${i < pr.p.claimed ? 'got' : i === tier ? 'claim' : ''}"><b>TIER ${i + 1}${i < pr.p.claimed ? ' ✓' : ''}</b>${esc(rewardLabel(r))}</div>`).join('')}</div>
      <div class="note" style="margin-top:8px">Matches played: ${pr.p.matches} · Wins: ${pr.p.wins}</div>
      <button class="btn ghost" data-a="back">Back</button></div>`);
    this.on('[data-a=back]', () => this.mainMenu());
  }

  settingsMenu(back: () => void) {
    const s = this.settings;
    this.show(`<div class="menu single"><div class="panel"><h2>Settings</h2>
      <div class="row"><label>Sensitivity</label><input type="range" id="sens" min="0.2" max="3" step="0.05" value="${s.sensitivity}"><span id="sensv">${s.sensitivity.toFixed(2)}</span></div>
      <div class="row"><label>Field of view</label><input type="range" id="fov" min="65" max="100" step="1" value="${s.fov}"><span id="fovv">${s.fov}</span></div>
      <div class="row"><label>Volume</label><input type="range" id="vol" min="0" max="1" step="0.05" value="${s.volume}"></div>
      <div class="row"><label>Invert look</label>${this.seg('inv', ['0', '1'], s.invertY ? '1' : '0', ['OFF', 'ON'])}</div>
      <div class="row"><label>Graphics</label>${this.seg('q', ['low', 'medium', 'high'], s.quality, ['LOW / MOBILE', 'MEDIUM', 'HIGH'])}</div>
      <div class="note">Graphics changes apply after reloading the page. LOW disables bloom and anti-aliasing for phones and older laptops; HIGH enables shadows.</div>
      <button class="btn" data-a="back">Done</button></div></div>`);
    const r = (id: string) => this.screen!.querySelector(`#${id}`) as HTMLInputElement;
    r('sens').addEventListener('input', () => { s.sensitivity = Number(r('sens').value); (this.screen!.querySelector('#sensv') as HTMLElement).textContent = s.sensitivity.toFixed(2); this.input.settings.sensitivity = s.sensitivity; this.save(); });
    r('fov').addEventListener('input', () => { s.fov = Number(r('fov').value); (this.screen!.querySelector('#fovv') as HTMLElement).textContent = String(s.fov); this.view.fov = s.fov; this.save(); });
    r('vol').addEventListener('input', () => { s.volume = Number(r('vol').value); this.sfx.setVolume(s.volume); this.save(); });
    this.bindSeg('inv', (v) => { s.invertY = v === '1'; this.input.settings.invertY = s.invertY; this.save(); });
    this.bindSeg('q', (v) => { s.quality = v as Quality; this.save(); });
    this.on('[data-a=back]', back);
  }

  controlsMenu(back: () => void) {
    this.show(`<div class="menu single"><div class="panel"><h2>Controls</h2><div class="help-grid">
      <span><span class="kbd">WASD</span></span><span>Move · <span class="kbd">SHIFT</span> sprint · <span class="kbd">SPACE</span> jump · <span class="kbd">C</span> crouch (hold: slower, steadier aim, smaller target)</span>
      <span><span class="kbd">LMB</span> / <span class="kbd">RMB</span></span><span>Fire / aim down sights</span>
      <span><span class="kbd">R</span></span><span>Reload</span>
      <span><span class="kbd">1</span> <span class="kbd">2</span> / wheel</span><span>Primary / secondary weapon (the secondary starts as a knife)</span>
      <span><span class="kbd">Q</span></span><span>Q power: VOLT, PHASE DASH or ARC MINE (chosen in your loadout)</span>
      <span><span class="kbd">E</span></span><span>E power: GRAVITY, MEND or SHROUD</span>
      <span><span class="kbd">F</span> or <span class="kbd">Q+E</span></span><span>STORM WELL fusion (only with VOLT + GRAVITY equipped, both ready)</span>
      <span><span class="kbd">TAB</span></span><span>Scoreboard · <span class="kbd">ESC</span> pause</span>
      <span>Controller</span><span>LS move · RS look · RT fire · LT aim · A jump · B crouch · X reload · Y swap weapon · LB Q power · RB E power · D-pad up STORM WELL · L3 sprint · View scoreboard · Menu pause</span>
      <span>Touch</span><span>Left stick move · drag right side to look · on-screen FIRE / AIM / JUMP / SWAP / powers · RUN and CRCH (crouch) toggles</span>
      </div><button class="btn" data-a="back">Back</button></div></div>`);
    this.on('[data-a=back]', back);
  }

  private save() { localStorage.setItem('rb_settings', JSON.stringify(this.settings)); }

  // ------------------------------------------------------------------ server messages
  private onServer(m: ServerMsg) {
    if (m.t === 'queueStatus') {
      this.queueStatus = m.status;
      if (m.status && !this.driver) this.searchingScreen();
    } else if (m.t === 'lobby') {
      this.lobby = m.lobby;
      if (m.lobby && !this.driver) this.lobbyScreen(m.lobby);
    } else if (m.t === 'error') {
      if (this.lobby && !this.driver) this.lobbyScreen(this.lobby, m.msg);
      else if (!this.driver) this.mainMenu(m.msg);
    } else if (m.t === 'matchStart') {
      this.queueStatus = null; this.lobby = null;
      if (this.driver) this.endMatch();
      this.beginMatch(new NetDriver(this.net, m.info, this.worldFor(m.info.mapId)));
      if (m.reconnect) this.hud?.flash('RECONNECTED', 'CONTROL RETURNED FROM BOT SUBSTITUTE', 3);
    }
  }

  // ------------------------------------------------------------------ match lifecycle
  private beginMatch(d: MatchDriver) {
    this.closeScreen();
    this.driver = d;
    this.resultShown = false;
    const map = mapById(d.state.info.mapId);
    if (this.view.map !== map) this.view.setMap(map);
    this.view.clearMatch();
    this.hud = new Hud(this.ui, this.view, this.worldFor(map.id), this.sfx);
    this.hud.setKeyHints(this.input.lastDevice);
    this.view.reticle = this.progress.p.equip.reticle;
    this.input.slot = 0;
    this.loadoutOpen = false;
    if (d.localId >= 0) d.setLoadout(this.currentLoadout(), this.progress.cosmeticCode);
    const mission = d instanceof LocalDriver ? d.mission?.mission : undefined;
    if (mission) { this.view.setZone(missionZone(mission)); this.hud.flash(`${mission.id} ${mission.title.toUpperCase()}`, objectiveText(mission.objective).toUpperCase(), 4); }
    this.touchUi = d.localId >= 0 ? this.input.mountTouch(this.ui) : undefined;
    const me = d.state.players.get(d.localId);
    if (me) this.input.setLook(me.yaw, me.pitch);
    // initial orientation comes from the spawn yaw once the first state arrives
    if (d instanceof LocalDriver && me) { const p = d.game.get(me.id)!; this.input.setLook(p.yaw, 0); }
    this.input.enabled = true;
    this.paused = false;
    this.specIdx = -1;
    this.view.spectateTarget = -1;
    if (d.localId >= 0 && d.state.phase === 'loadout') this.openLoadoutOverlay();
    else if (d.localId >= 0) this.input.lock();
    else this.cycleSpectate(1);
  }

  private endMatch() {
    this.loadoutOpen = false;
    this.objEl?.remove(); this.objEl = null;
    this.driver?.leave();
    this.driver = null;
    this.hud?.dispose(); this.hud = null;
    this.touchUi?.remove(); this.touchUi = undefined;
    this.view.clearMatch();
    this.input.enabled = false; this.input.unlock();
  }

  private togglePause() {
    if (!this.driver) return;
    if (this.paused) { this.paused = false; this.closeScreen(); if (this.driver.localId >= 0) this.input.lock(); return; }
    this.paused = true;
    this.input.unlock();
    const offline = !this.driver.online;
    this.show(`<div class="menu single"><div class="panel"><h2>Paused <span class="sub">${offline ? 'PRACTICE CONTINUES IN THE BACKGROUND' : 'MATCH IS STILL LIVE'}</span></h2>
      <div class="note">${composition(this.driver)}</div>
      <button class="btn primary" data-a="resume">Resume</button>
      ${this.driver.localId >= 0 ? '<button class="btn" data-a="loadout">Change Loadout <small>APPLIES AT NEXT RESPAWN</small></button>' : ''}
      <button class="btn" data-a="settings">Settings</button>
      <button class="btn" data-a="controls">Controls</button>
      <button class="btn ghost" data-a="leave">Leave Match${offline ? '' : ' <small>A BOT WILL TAKE YOUR SLOT</small>'}</button></div></div>`, 'screen clear');
    this.on('[data-a=resume]', () => this.togglePause());
    this.on('[data-a=settings]', () => this.settingsMenu(() => { this.paused = false; this.togglePause(); }));
    this.on('[data-a=controls]', () => this.controlsMenu(() => { this.paused = false; this.togglePause(); }));
    this.on('[data-a=loadout]', () => this.loadoutScreen('pause'));
    this.on('[data-a=leave]', () => { this.endMatch(); this.mainMenu(); });
  }

  private showResults() {
    const d = this.driver!;
    this.resultShown = true;
    this.input.unlock();
    this.input.enabled = false;
    // rewards: XP towards the Rift Pass and credits for the shop (players only, not spectators)
    let rewards = '';
    const me = d.state.players.get(d.localId), res = d.state.result;
    const run = d instanceof LocalDriver ? d.mission : null;
    if (run) { this.missionResults(d as LocalDriver); return; }
    if (me && res) {
      const mine = res.players.find((p) => p.id === me.id);
      const r = this.progress.award({ score: mine?.score ?? me.score, kills: mine?.kills ?? me.kills, assists: mine?.assists ?? me.assists, won: res.winner === me.team, draw: res.winner === -1 });
      rewards = `<div class="note" style="text-align:center;font-size:16px;margin:6px 0 10px">+${r.xp} XP · <span class="credits">+${r.credits} CR</span> · Rift Pass tier ${this.progress.tier}/${PASS_TIERS}${r.unlocked.length ? `<br>Unlocked: ${r.unlocked.map((u) => esc(rewardLabel(u))).join(' · ')}` : ''}</div>`;
    }
    setTimeout(() => {
      if (this.driver !== d) return;
      this.show(`<div class="menu single" style="width:min(860px,96vw)"><div class="panel"><div class="scoreboard on results">${scoreboardHtml(d)}</div>${rewards}
        ${d.online ? '' : '<button class="btn primary" data-a="again">Play Again</button>'}<button class="btn" data-a="menu">Return to Menu</button></div></div>`, 'screen clear');
      this.on('[data-a=again]', () => { this.endMatch(); this.startPractice(this.practiceOpts!); });
      this.on('[data-a=menu]', () => { if (d.online) this.net.clearToken(); this.endMatch(); this.mainMenu(); });
    }, 2500);
  }

  /** Campaign debrief: stars, rewards, story unlocks and what comes next. */
  private missionResults(d: LocalDriver) {
    const run = d.mission!, m = run.mission, p = run.progress;
    const r = this.progress.completeMission(m, p.won, p.stars);
    const next = MISSIONS[MISSIONS.indexOf(m) + 1];
    const star = (on: boolean, why: string) => `<div class="star ${on ? 'on' : ''}"><b>★</b><span>${why}</span></div>`;
    setTimeout(() => {
      if (this.driver !== d) return;
      this.show(`<div class="menu single" style="width:min(760px,96vw)"><div class="panel debrief">
        <h2>${p.won ? 'MISSION COMPLETE' : 'MISSION FAILED'} <span class="sub">${m.id} · ${esc(m.title.toUpperCase())}</span></h2>
        ${p.won ? `<div class="stars3">${star(true, 'Objective')}${star(p.deaths <= 1, 'At most 1 death')}${star(p.elapsed <= m.par, `Under ${m.par}s`)}</div>
          <div class="radio"><p>${esc(m.debrief)}</p></div>` : `<div class="note" style="color:#ff6a6a;font-size:16px">${esc(p.failReason ?? 'Objective failed')} - ${esc(objectiveText(m.objective))}: ${Math.floor(p.value)}/${p.goal}</div>`}
        <div class="note" style="text-align:center;font-size:15px">Time ${Math.round(p.elapsed)}s · deaths ${p.deaths} · +${r.xp} XP · <span class="credits">+${r.credits} CR</span>${r.passRewards.length ? `<br>Rift Pass: ${r.passRewards.map((u) => esc(rewardLabel(u))).join(' · ')}` : ''}</div>
        ${r.newUnlocks.length ? `<div class="unlocked">UNLOCKED FOR THE CAMPAIGN: ${r.newUnlocks.map((u) => `<b>${esc(itemName(u))}</b>`).join(' · ')}</div>` : ''}
        ${p.won && next && this.progress.missionOpen(next) ? `<button class="btn primary" data-a="next">Next: ${next.id} ${esc(next.title)}</button>` : ''}
        ${p.won && !next ? '<div class="unlocked">CAMPAIGN COMPLETE - THANK YOU, OPERATOR.</div>' : ''}
        <button class="btn ${p.won ? '' : 'primary'}" data-a="again">Retry Mission</button>
        <button class="btn" data-a="campaign">Campaign</button><button class="btn ghost" data-a="menu">Main Menu</button></div></div>`, 'screen clear');
      this.on('[data-a=next]', () => { this.endMatch(); this.briefingScreen(next); });
      this.on('[data-a=again]', () => { this.endMatch(); this.startMission(m); });
      this.on('[data-a=campaign]', () => { this.endMatch(); this.campaignScreen(); });
      this.on('[data-a=menu]', () => { this.endMatch(); this.mainMenu(); });
    }, 2500);
  }

  private cycleSpectate(dir: number) {
    const d = this.driver;
    if (!d || d.localId >= 0 || this.paused) return;
    const alive = [...d.state.players.values()].filter((p) => p.alive);
    if (!alive.length) { this.view.spectateTarget = -1; return; }
    this.specIdx = (this.specIdx + dir + alive.length + 1) % (alive.length + 1);
    this.view.spectateTarget = this.specIdx === alive.length ? -1 : alive[this.specIdx].id;
  }

  // ------------------------------------------------------------------ loop
  private frame() {
    requestAnimationFrame(() => this.frame());
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.prevFrame = this.last;
    this.last = now;
    this.pollPadMenu();
    const d = this.driver;
    if (!d) { this.view.renderMenu(dt); if (this.screen?.dataset.kind === 'search') this.searchingScreen(); return; }
    if (this.loadoutOpen && d.state.phase !== 'loadout') this.closeLoadoutOverlay();
    if (this.loadoutOpen) this.updateLoadoutOverlay();
    const active = !this.paused && !this.resultShown && !this.loadoutOpen;
    this.input.enabled = active;
    this.input.zoom = this.view.zoom;
    for (const e of d.state.events) {
      // the simulation puts you back on the primary at every spawn / Arsenal Run promotion
      if ((e.t === 'spawn' || e.t === 'arsenal') && e.id === d.localId) this.input.slot = 0;
    }
    d.update(dt, () => this.input.sample(1 / 30));
    if (d instanceof NetDriver) {
      const r = d.consumeLookReset();
      if (r) this.input.setLook(r.yaw, r.pitch);
      d.setLocalLook(this.input.yaw, this.input.pitch);
    }
    const me = d.state.players.get(d.localId);
    if (me && !me.alive) {
      // keep look aligned with the respawn facing
      if (d instanceof LocalDriver) { const p = d.game.get(me.id)!; this.input.setLook(p.yaw, 0); }
    }
    const spec = d.state.players.get(this.view.spectateTarget) ?? null;
    if (spec && !spec.alive) this.cycleSpectate(1);
    this.hud?.onEvents(d);
    this.view.renderMatch(dt, d, { yaw: this.input.yaw, pitch: this.input.pitch });
    this.view.adaptResolution((now - this.prevFrame) / 1000);
    this.hud?.setKeyHints(this.input.lastDevice);
    this.hud?.update(dt, d, this.input.scoreboard, spec);
    this.updateObjective(d);
    if (d.state.phase === 'ended' && d.state.result && !this.resultShown) this.showResults();
  }

  /** Gamepad navigation for menus (D-pad / stick to move focus, A to select, B to go back). */
  private pollPadMenu() {
    const gp = (navigator.getGamepads?.() ?? []).find((g) => g && g.mapping === 'standard');
    if (!gp) return;
    const b = gp.buttons.map((x) => x.pressed);
    const edge = (i: number) => b[i] && !this.padPrev[i];
    const stickUp = gp.axes[1] < -0.6 && !(this.padPrev as unknown as { su?: boolean }).su;
    const stickDown = gp.axes[1] > 0.6 && !(this.padPrev as unknown as { sd?: boolean }).sd;
    if (this.screen && (!this.driver || this.paused || this.resultShown)) {
      const items = [...this.screen.querySelectorAll<HTMLElement>('.btn:not(:disabled), .seg button, input')];
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (edge(13) || stickDown) items[(i + 1) % items.length]?.focus();
      if (edge(12) || stickUp) items[(i - 1 + items.length) % items.length]?.focus();
      if (edge(14)) items[(i - 1 + items.length) % items.length]?.focus();
      if (edge(15)) items[(i + 1) % items.length]?.focus();
      if (edge(0)) (document.activeElement as HTMLElement)?.click();
      if (edge(1)) (this.screen.querySelector('[data-a=back],[data-a=resume],[data-a=cancel]') as HTMLElement)?.click();
    } else if (this.driver && this.driver.localId < 0) {
      if (edge(4)) this.cycleSpectate(-1);
      if (edge(5)) this.cycleSpectate(1);
    }
    const prev = b as boolean[] & { su?: boolean; sd?: boolean };
    prev.su = gp.axes[1] < -0.6; prev.sd = gp.axes[1] > 0.6;
    this.padPrev = prev;
  }
}

new App();
