import { DIFFICULTY } from '../shared/ai/profiles';
import { TEAM_NAMES } from '../shared/config';
import type { LobbyState } from '../shared/match/lobby';
import type { QueueStatus } from '../shared/match/matchmaker';
import { NEXUS_09 } from '../shared/map/nexus09';
import { NavGrid } from '../shared/nav/navgrid';
import type { ServerMsg } from '../shared/net/protocol';
import type { Difficulty } from '../shared/sim/types';
import { World } from '../shared/world/world';
import { Sfx } from './audio';
import { InputManager } from './input/input';
import { LocalDriver, type PracticeOptions } from './localDriver';
import { NetClient } from './net/client';
import { NetDriver } from './netDriver';
import { SceneView, type Quality } from './render/view';
import type { MatchDriver } from './state';
import { Hud, composition, scoreboardHtml } from './ui/hud';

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

class App {
  readonly ui = document.getElementById('ui')!;
  readonly canvas = document.getElementById('game') as HTMLCanvasElement;
  settings = loadSettings();
  view: SceneView;
  world = new World(NEXUS_09);
  nav: NavGrid | null = null;
  input: InputManager;
  sfx = new Sfx();
  net = new NetClient();
  driver: MatchDriver | null = null;
  hud: Hud | null = null;
  screen: HTMLElement | null = null;
  paused = false;
  practiceOpts: PracticeOptions | null = null;
  private last = performance.now();
  private queueStatus: QueueStatus | null = null;
  private lobby: LobbyState | null = null;
  private padPrev: boolean[] = [];
  private touchUi: HTMLElement | undefined;
  private specIdx = -1;
  private resultShown = false;

  constructor() {
    this.view = new SceneView(this.canvas, NEXUS_09, this.settings.quality);
    this.view.fov = this.settings.fov;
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
    this.mainMenu();
    requestAnimationFrame(() => this.frame());
    // expose a tiny debug/test surface (used by the automated browser smoke test)
    (window as unknown as { riftbreak: unknown }).riftbreak = this;
  }

  // ------------------------------------------------------------------ screens
  private show(html: string, cls = 'screen'): HTMLElement {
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
  private closeScreen() { this.screen?.remove(); this.screen = null; }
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
    this.show(`<div class="menu">
      <div class="brand"><h1 class="logo">RIFTBREAK</h1><div class="tag">Fuse your powers · Break the rift</div>
        <div class="brief">NEXUS-09 · classified rift research facility. Two powers, one fusion: combine <b style="color:#7fe3ff">VOLT</b> and <b style="color:#c58bff">GRAVITY</b> into a <b style="color:#ffd34d">STORM WELL</b>. Play online, or train any time against tactical AI operators.</div></div>
      <div class="panel"><h2>Deploy</h2>
        <div class="row"><label>Callsign</label><input type="text" id="name" maxlength="16" value="${esc(this.settings.name)}"></div>
        <button class="btn primary" data-a="quick">Quick Match <small>ONLINE · BOTS FILL EMPTY SLOTS</small></button>
        <button class="btn" data-a="practice">Practice vs Bots <small>OFFLINE · NO CONNECTION</small></button>
        <button class="btn" data-a="private">Private Match <small>LOBBY CODE · BOT DIFFICULTY</small></button>
        <button class="btn ghost" data-a="settings">Settings</button>
        <button class="btn ghost" data-a="controls">Controls</button>
        <div class="err">${esc(err)}</div>
      </div></div>`);
    const name = this.screen!.querySelector('#name') as HTMLInputElement;
    name.addEventListener('change', () => { this.settings.name = name.value.trim().slice(0, 16) || DEFAULTS.name; this.save(); });
    this.on('[data-a=quick]', () => this.quickMatchMenu());
    this.on('[data-a=practice]', () => this.practiceMenu());
    this.on('[data-a=private]', () => this.privateMenu());
    this.on('[data-a=settings]', () => this.settingsMenu(() => this.mainMenu()));
    this.on('[data-a=controls]', () => this.controlsMenu(() => this.mainMenu()));
  }

  practiceMenu() {
    const o: PracticeOptions = this.practiceOpts ?? { teamSize: 2, difficulty: 'normal', role: 'play', playerName: this.settings.name };
    this.show(`<div class="menu single"><div class="panel"><h2>Practice vs Bots <span class="sub">OFFLINE</span></h2>
      <div class="row"><label>Mode</label>${this.seg('size', [2, 3, 4, 5], o.teamSize, ['2v2', '3v3', '4v4', '5v5'])}</div>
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
    this.bindSeg('diff', (v) => { o.difficulty = v as Difficulty; });
    this.bindSeg('role', (v) => { o.role = v as 'play' | 'spectate'; upd(); });
    this.on('[data-a=back]', () => this.mainMenu());
    this.on('[data-a=go]', () => { o.playerName = this.settings.name; this.practiceOpts = o; this.startPractice(o); });
  }

  private startPractice(o: PracticeOptions) {
    this.show(`<div class="menu single"><div class="panel"><h2>Loading NEXUS-09</h2><div class="note">Generating navigation data...</div></div></div>`);
    setTimeout(() => {
      if (!this.nav) this.nav = new NavGrid(this.world);
      this.beginMatch(new LocalDriver(o, this.nav));
    }, 30);
  }

  async ensureOnline(): Promise<boolean> {
    if (this.net.connected) return true;
    try { await this.net.connect(this.settings.name); return true; }
    catch (e) { this.mainMenu(`Online play unavailable: ${(e as Error).message}. Practice vs Bots works offline.`); return false; }
  }

  quickMatchMenu() {
    let size = 2;
    this.show(`<div class="menu single"><div class="panel"><h2>Quick Match <span class="sub">TEAM CLASH</span></h2>
      <div class="row"><label>Mode</label>${this.seg('size', [2, 3, 4, 5], size, ['2v2', '3v3', '4v4', '5v5'])}</div>
      <div class="note">Real players are matched first. If not enough operators are online, empty slots are filled with bots so you never wait long.</div>
      <button class="btn primary" data-a="go">Find Match</button><button class="btn ghost" data-a="back">Back</button></div></div>`);
    this.bindSeg('size', (v) => { size = Number(v); });
    this.on('[data-a=back]', () => this.mainMenu());
    this.on('[data-a=go]', async () => {
      if (!(await this.ensureOnline())) return;
      this.net.send({ t: 'queue', teamSize: size });
      this.searchingScreen();
    });
  }

  private searchingScreen() {
    const s = this.queueStatus;
    const body = s ? `<div class="row"><span class="status-pulse"></span><b>SEARCHING FOR OPERATORS</b></div>
      <div class="note">${s.teamSize}v${s.teamSize} TEAM CLASH · Humans found: <b>${s.humansFound}/${s.needed}</b> · ${Math.floor(s.elapsed)}s</div>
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
      <div class="row"><label>Mode</label>${this.seg('size', [1, 2, 3, 4, 5], size, ['1v1', '2v2', '3v3', '4v4', '5v5'])}</div>
      <div class="row"><label>Bot difficulty</label>${this.seg('diff', DIFFS, diff, DIFFS.map((d) => DIFFICULTY[d].label))}</div>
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
      <div class="row"><label>Mode</label>${host ? this.seg('size', [1, 2, 3, 4, 5], l.teamSize, ['1v1', '2v2', '3v3', '4v4', '5v5']) : `<b>${l.teamSize}v${l.teamSize}</b>`}</div>
      <div class="row"><label>Bot difficulty</label>${host ? this.seg('diff', DIFFS, l.botDifficulty, DIFFS.map((d) => DIFFICULTY[d].label)) : `<b>${l.botDifficulty.toUpperCase()}</b>`}</div>
      <div class="row"><label>Fill with bots</label>${host ? this.seg('fill', ['1', '0'], l.fillBots ? '1' : '0', ['ON', 'OFF']) : `<b>${l.fillBots ? 'ON' : 'OFF'}</b>`}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px"><table class="roster"><tr><td class="t0"><b>${TEAM_NAMES[0]}</b></td></tr>${teamRows(0)}</table><table class="roster"><tr><td class="t1"><b>${TEAM_NAMES[1]}</b></td></tr>${teamRows(1)}</table></div>
      <div class="note">Spectators: ${l.members.filter((m) => m.role === 'spectator').map((m) => esc(m.name)).join(', ') || 'none'} · Match will contain <b>${players.length}</b> human${players.length === 1 ? '' : 's'} and <b>${bots}</b> bot${bots === 1 ? '' : 's'}${players.length === 0 ? ' (bot-only match)' : ''}.</div>
      <div class="row">${this.seg('role', ['0', '1', 'spectator'], String(me?.role ?? 0), [`JOIN ${TEAM_NAMES[0]}`, `JOIN ${TEAM_NAMES[1]}`, 'SPECTATE'])}</div>
      ${host ? '<button class="btn primary" data-a="start">Start Match</button>' : '<div class="note">Waiting for the host to start...</div>'}
      <button class="btn ghost" data-a="leave">Leave Lobby</button><div class="err">${esc(err)}</div></div></div>`);
    this.bindSeg('size', (v) => this.net.send({ t: 'lobbyConfig', teamSize: Number(v) }));
    this.bindSeg('diff', (v) => this.net.send({ t: 'lobbyConfig', botDifficulty: v as Difficulty }));
    this.bindSeg('fill', (v) => this.net.send({ t: 'lobbyConfig', fillBots: v === '1' }));
    this.bindSeg('role', (v) => this.net.send({ t: 'lobbyRole', role: v === 'spectator' ? 'spectator' : (Number(v) as 0 | 1) }));
    this.on('[data-a=start]', () => this.net.send({ t: 'startLobby' }));
    this.on('[data-a=leave]', () => { this.net.send({ t: 'leaveLobby' }); this.lobby = null; this.mainMenu(); });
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
      <span><span class="kbd">WASD</span></span><span>Move · <span class="kbd">SHIFT</span> sprint · <span class="kbd">SPACE</span> jump</span>
      <span><span class="kbd">LMB</span> / <span class="kbd">RMB</span></span><span>Fire / aim down sights</span>
      <span><span class="kbd">R</span></span><span>Reload</span>
      <span><span class="kbd">Q</span></span><span>VOLT - electrical projectile, disrupts enemy abilities on a direct hit</span>
      <span><span class="kbd">E</span></span><span>GRAVITY - projectile that pulls nearby enemies to its centre</span>
      <span><span class="kbd">F</span> or <span class="kbd">Q+E</span></span><span>STORM WELL fusion - gravity field that chains lightning between enemies (needs both powers ready)</span>
      <span><span class="kbd">TAB</span></span><span>Scoreboard · <span class="kbd">ESC</span> pause</span>
      <span>Controller</span><span>LS move · RS look · RT fire · LT aim · A jump · X reload · LB VOLT · RB GRAVITY · Y STORM WELL · L3 sprint · View scoreboard · Menu pause</span>
      <span>Touch</span><span>Left stick move · drag right side to look · on-screen FIRE / AIM / JUMP / powers</span>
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
      this.beginMatch(new NetDriver(this.net, m.info, this.world));
      if (m.reconnect) this.hud?.flash('RECONNECTED', 'CONTROL RETURNED FROM BOT SUBSTITUTE', 3);
    }
  }

  // ------------------------------------------------------------------ match lifecycle
  private beginMatch(d: MatchDriver) {
    this.closeScreen();
    this.driver = d;
    this.resultShown = false;
    this.view.clearMatch();
    this.hud = new Hud(this.ui, this.view, this.world, this.sfx);
    this.hud.setKeyHints(this.input.lastDevice);
    this.touchUi = d.localId >= 0 ? this.input.mountTouch(this.ui) : undefined;
    const me = d.state.players.get(d.localId);
    if (me) this.input.setLook(me.yaw, me.pitch);
    // initial orientation comes from the spawn yaw once the first state arrives
    if (d instanceof LocalDriver && me) { const p = d.game.get(me.id)!; this.input.setLook(p.yaw, 0); }
    this.input.enabled = true;
    this.paused = false;
    this.specIdx = -1;
    this.view.spectateTarget = -1;
    if (d.localId >= 0) this.input.lock();
    else this.cycleSpectate(1);
  }

  private endMatch() {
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
      <button class="btn" data-a="settings">Settings</button>
      <button class="btn" data-a="controls">Controls</button>
      <button class="btn ghost" data-a="leave">Leave Match${offline ? '' : ' <small>A BOT WILL TAKE YOUR SLOT</small>'}</button></div></div>`, 'screen clear');
    this.on('[data-a=resume]', () => this.togglePause());
    this.on('[data-a=settings]', () => this.settingsMenu(() => { this.paused = false; this.togglePause(); }));
    this.on('[data-a=controls]', () => this.controlsMenu(() => { this.paused = false; this.togglePause(); }));
    this.on('[data-a=leave]', () => { this.endMatch(); this.mainMenu(); });
  }

  private showResults() {
    const d = this.driver!;
    this.resultShown = true;
    this.input.unlock();
    this.input.enabled = false;
    setTimeout(() => {
      if (this.driver !== d) return;
      this.show(`<div class="menu single" style="width:min(860px,96vw)"><div class="panel">${scoreboardHtml(d)}
        ${d.online ? '' : '<button class="btn primary" data-a="again">Play Again</button>'}<button class="btn" data-a="menu">Return to Menu</button></div></div>`, 'screen clear');
      this.on('[data-a=again]', () => { this.endMatch(); this.startPractice(this.practiceOpts!); });
      this.on('[data-a=menu]', () => { if (d.online) this.net.clearToken(); this.endMatch(); this.mainMenu(); });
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
    this.last = now;
    this.pollPadMenu();
    const d = this.driver;
    if (!d) { this.view.renderMenu(dt); if (this.screen?.dataset.kind === 'search') this.searchingScreen(); return; }
    const active = !this.paused && !this.resultShown;
    this.input.enabled = active;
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
    this.hud?.setKeyHints(this.input.lastDevice);
    this.hud?.update(dt, d, this.input.scoreboard, spec);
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
