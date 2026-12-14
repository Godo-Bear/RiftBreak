import { PLAYER, POWERS, TEAM_NAMES } from '../../shared/config';
import { headYOf } from '../../shared/sim/movement';
import { ABILITY_INFO, canFuse, magSize, weaponIn, WEAPONS, type WeaponId } from '../../shared/loadout';
import { ARSENAL_LADDER, MODES } from '../../shared/modes';
import { v3, yawTo, wrapAngle } from '../../shared/math';
import type { World } from '../../shared/world/world';
import type { Sfx } from '../audio';
import type { SceneView } from '../render/view';
import type { MatchDriver, ViewPlayer } from '../state';
import { ICONS } from './icons';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Human / bot identification shown everywhere a player name appears. */
export function badgeFor(p: ViewPlayer): string {
  if (p.botSlot) return `<span class="badge bot">BOT</span>`;
  if (p.botControlled) return `<span class="badge sub" title="Disconnected - a bot is substituting">BOT SUB</span>`;
  return `<span class="badge human">HUMAN</span>`;
}

export function composition(d: MatchDriver): string {
  let humans = 0, bots = 0;
  for (const p of d.state.players.values()) (p.botControlled ? bots++ : humans++);
  const size = d.state.info.cfg.teamSize;
  const story = (d as { mission?: { mission: { id: string; title: string } } | null }).mission?.mission;
  if (story) {
    let a = 0, b = 0;
    for (const p of d.state.players.values()) (p.team === 0 ? a++ : b++);
    return `STORY ${story.id} · ${a}v${b} · ${a > 1 ? `YOU + ${a - 1} ALL${a === 2 ? 'Y' : 'IES'}` : 'SOLO'}`;
  }
  return `${size}v${size} ${(MODES[d.state.info.cfg.mode] ?? MODES.clash).name} · ${humans} HUMAN${humans === 1 ? '' : 'S'} · ${bots} BOT${bots === 1 ? '' : 'S'}${bots ? ` (${d.state.info.botDifficulty.toUpperCase()})` : ''}`;
}

export class Hud {
  readonly el: HTMLDivElement;
  private q: Record<string, HTMLElement> = {};
  private feed: { html: string; t: number }[] = [];
  private hitT = 0; private killHit = false;
  private dmg: { yaw: number; t: number }[] = [];
  private centerMsg: { big: string; small: string; t: number } | null = null;
  private tags = new Map<number, HTMLDivElement>();
  private fpsAcc = 0; private fpsN = 0; private fps = 0;
  private lastHealth = 100;
  private device: 'kbm' | 'pad' | 'touch' = 'kbm';
  private abilKey = '';
  private slotKey = '';

  constructor(root: HTMLElement, private view: SceneView, private world: World, private sfx: Sfx) {
    this.el = document.createElement('div');
    this.el.id = 'hud';
    this.el.innerHTML = `
      <div class="vignette" data-q="vig"></div>
      <div class="hud-top"><div class="sc t0" data-q="s0">0</div><div class="clock"><small data-q="phase">TEAM CLASH</small><span data-q="clock">0:00</span></div><div class="sc t1" data-q="s1">0</div></div>
      <div class="hud-comp" data-q="comp"></div>
      <div class="dmg-ind" data-q="dmg"></div>
      <div class="crosshair" data-q="xh"><i class="h" data-q="xl"></i><i class="h" data-q="xr"></i><i class="v" data-q="xu"></i><i class="v" data-q="xd"></i><i class="dot"></i></div>
      <div class="hitmarker" data-q="hit"></div>
      <div class="killfeed" data-q="feed"></div>
      <div class="center-msg" data-q="center"></div>
      <div data-q="tags"></div>
      <div class="vitals" data-q="vitals"><div class="hp-label"><span>INTEGRITY</span><span data-q="team"></span></div><div class="hp-num" data-q="hp">100</div><div class="hpbar" data-q="hpbar"><div data-q="hpfill" style="width:100%"></div></div></div>
      <div class="scope-ov" data-q="scope"><div class="lens"></div></div>
      <div class="powers" data-q="powers">
        <div class="power" data-q="pwq"><div class="ico" data-q="pv"><span data-q="pvi"></span><div class="cd" data-q="pvc"></div><div class="cdt" data-q="pvt"></div></div><div class="nm" data-q="pvn">VOLT</div><div class="key" data-q="kv">Q</div></div>
        <div class="power storm" data-q="pws"><div class="ico" data-q="ps">${ICONS.storm}<div class="cd" data-q="psc"></div><div class="cdt" data-q="pst"></div></div><div class="nm">STORM WELL</div><div class="key" data-q="ks">F</div></div>
        <div class="power" data-q="pwe"><div class="ico" data-q="pg"><span data-q="pgi"></span><div class="cd" data-q="pgc"></div><div class="cdt" data-q="pgt"></div></div><div class="nm" data-q="pgn">GRAVITY</div><div class="key" data-q="kg">E</div></div>
      </div>
      <div class="arsenal" data-q="arsenal"></div>
      <div class="slots" data-q="slots"></div>
      <div class="disrupt-msg" data-q="disrupt"></div>
      <div class="ammo" data-q="ammo"><div class="reload" data-q="reload"></div><div><span class="mag" data-q="mag">30</span> <span class="res" data-q="res">/ 180</span></div><div class="wname" data-q="wname"></div></div>
      <div class="spec-bar" data-q="spec" style="display:none"></div>
      <div class="netinfo" data-q="net"></div>
      <div class="scoreboard" data-q="board"></div>`;
    root.appendChild(this.el);
    this.el.querySelectorAll<HTMLElement>('[data-q]').forEach((e) => { this.q[e.dataset.q!] = e; });
  }

  setKeyHints(device: 'kbm' | 'pad' | 'touch') {
    const k = device === 'pad' ? ['LB', '▲', 'RB'] : device === 'touch' ? ['', '', ''] : ['Q', 'F', 'E'];
    this.device = device;
    this.q.kv.textContent = k[0]; this.q.ks.textContent = k[1]; this.q.kg.textContent = k[2];
  }

  /** Process this frame's events (hit markers, kill feed, sounds). */
  onEvents(d: MatchDriver) {
    const st = d.state, me = d.localId;
    const meP = st.players.get(me);
    const cam = this.view.camera.position;
    const camYaw = this.view.camera.rotation.y;
    const spatial = (p: { x: number; z: number }) => {
      const dist = Math.hypot(p.x - cam.x, p.z - cam.z);
      const rel = wrapAngle(yawTo(cam.x, cam.z, p.x, p.z) - camYaw);
      return { dist, pan: -Math.sin(rel) * 0.8 };
    };
    for (const e of st.events) {
      if (e.t === 'shot') {
        const sh = st.players.get(e.id);
        const s = spatial(e.from); this.sfx.shot(e.id === me, s.dist, s.pan, sh ? weaponIn(sh.loadout, sh.slot) : 'vk7');
      }
      else if (e.t === 'swap' && e.id === me) this.sfx.swap();
      else if (e.t === 'ability') { const a = st.players.get(e.id); if (a) { const s = spatial(a.pos); this.sfx.ability(e.kind, s.dist, s.pan); } }
      else if (e.t === 'arsenal') {
        const a = st.players.get(e.id);
        if (e.id === me) this.flash(e.level >= ARSENAL_LADDER.length ? 'ARSENAL COMPLETE' : `STAGE ${e.level + 1}/${ARSENAL_LADDER.length}`, e.level >= ARSENAL_LADDER.length ? '' : `NOW: ${WEAPONS[ARSENAL_LADDER[e.level]].name.toUpperCase()}`, 1.4);
        else if (a && e.level === ARSENAL_LADDER.length - 1) this.feed.push({ html: `<div><span class="t${a.team}">${esc(a.name)}</span><span class="src">REACHED THE KNIFE STAGE</span></div>`, t: 6 });
      }
      else if (e.t === 'hit') {
        if (e.attacker === me) { this.hitT = 0.12; this.killHit = false; this.sfx.hit(e.head); }
        if (e.target === me) {
          const a = st.players.get(e.attacker);
          if (a && meP) this.dmg.push({ yaw: yawTo(meP.pos.x, meP.pos.z, a.pos.x, a.pos.z), t: 1 });
          this.sfx.hurt();
        }
      } else if (e.t === 'kill') {
        const k = st.players.get(e.killer), v = st.players.get(e.victim);
        if (!v) continue;
        const src = e.src in WEAPONS ? WEAPONS[e.src as WeaponId].short : e.src === 'rifle' ? 'VK-7' : e.src.toUpperCase();
        const name = (p: ViewPlayer) => `<span class="t${p.team}">${esc(p.name)}</span>${p.botControlled ? ' <span class="badge bot">BOT</span>' : ''}`;
        const html = k ? `${name(k)}<span class="src">[${src}]</span>${name(v)}` : `${name(v)}<span class="src">[${src}]</span>`;
        this.feed.push({ html: `<div class="${e.killer === me || e.victim === me ? 'me' : ''}">${html}</div>`, t: 6 });
        if (e.killer === me) { this.hitT = 0.3; this.killHit = true; this.sfx.kill(); this.flash(`ELIMINATED ${v.name.toUpperCase()}`, '+100', 1.6); }
        if (e.victim === me && k) this.flash('YOU WERE ELIMINATED', `BY ${k.name.toUpperCase()}${k.botControlled ? ' [BOT]' : ''}`, 3);
      } else if (e.t === 'cast') { const s = spatial(e.pos); this.sfx.cast(e.kind, s.dist, s.pan); }
      else if (e.t === 'burst') { const s = spatial(e.pos); this.sfx.burst(e.kind, s.dist, s.pan); }
      else if (e.t === 'chain') { const s = spatial(e.pts[0]); this.sfx.zap(s.dist, s.pan); }
      else if (e.t === 'reload' && e.id === me) this.sfx.reload();
      else if (e.t === 'disrupt' && e.target === me) this.flash('ABILITIES DISRUPTED', 'VOLT IMPACT', 1.5);
      else if (e.t === 'ammo' && e.id === me) this.flash('AMMO RESUPPLIED', '', 1.2);
      else if (e.t === 'takeover') {
        const p = st.players.get(e.id);
        if (p && e.id !== me) this.feed.push({ html: `<div><span class="t${p.team}">${esc(p.name)}</span><span class="src">${e.by === 'bot' ? 'DISCONNECTED · BOT SUBSTITUTE' : 'RECONNECTED'}</span></div>`, t: 6 });
      }
    }
    while (this.feed.length > 6) this.feed.shift();
  }

  flash(big: string, small: string, t: number) { this.centerMsg = { big, small, t }; }

  update(dt: number, d: MatchDriver, showBoard: boolean, spectating: ViewPlayer | null) {
    const st = d.state, q = this.q;
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc > 0.5) { this.fps = Math.round(this.fpsN / this.fpsAcc); this.fpsAcc = 0; this.fpsN = 0; }
    q.net.textContent = `${this.fps} FPS${d.online ? ` · ${st.ping} MS` : ' · OFFLINE'}`;
    q.s0.textContent = String(st.scores[0]); q.s1.textContent = String(st.scores[1]);
    const tl = Math.max(0, Math.ceil(st.timeLeft));
    q.clock.textContent = `${Math.floor(tl / 60)}:${String(tl % 60).padStart(2, '0')}`;
    const mode = MODES[st.info.cfg.mode] ?? MODES.clash;
    q.phase.textContent = st.phase === 'loadout' ? 'LOADOUT' : st.phase === 'warmup' ? 'STARTING' : mode.id === 'arsenal' ? 'ARSENAL RUN · KNIFE KILL WINS' : st.info.cfg.scoreLimit >= 9999 ? `${mode.name === 'TEAM CLASH' ? 'STORY MISSION' : mode.name}` : `${mode.name} · FIRST TO ${st.info.cfg.scoreLimit}`;
    q.comp.textContent = composition(d);

    const me = st.players.get(d.localId);
    const show = (k: string, on: boolean) => { q[k].style.display = on ? '' : 'none'; };
    const playing = !!me;
    show('vitals', playing); show('ammo', playing); show('powers', playing); show('slots', playing); show('xh', playing && !!me?.alive);
    show('arsenal', mode.id === 'arsenal' && playing);
    q.scope.classList.toggle('on', this.view.scoped && !!me?.alive);
    show('spec', !playing);
    if (!playing) {
      q.spec.innerHTML = spectating
        ? `SPECTATING <b class="t${spectating.team}">${esc(spectating.name)}</b> ${badgeFor(spectating)} <span class="note">${spectating.personality.toUpperCase()} · ${spectating.difficulty.toUpperCase()} · HP ${Math.ceil(spectating.health)}</span> &nbsp; <span class="kbd">CLICK</span>/<span class="kbd">LB RB</span> SWITCH`
        : `SPECTATOR OVERVIEW &nbsp; <span class="kbd">CLICK</span> FOLLOW A BOT`;
    }

    if (me) {
      q.team.textContent = TEAM_NAMES[me.team];
      q.team.className = `t${me.team}`;
      const hp = Math.max(0, Math.ceil(me.health));
      q.hp.textContent = String(hp);
      q.hpfill.style.width = `${hp}%`;
      q.hpbar.classList.toggle('low', hp < 35);
      if (me.health < this.lastHealth - 0.5) q.vig.style.boxShadow = `inset 0 0 ${120 + (100 - hp)}px rgba(255,0,30,${0.15 + (100 - hp) / 220})`;
      else if (hp > 60) q.vig.style.boxShadow = 'inset 0 0 160px rgba(255,0,30,0)';
      this.lastHealth = me.health;
      const W = WEAPONS[weaponIn(me.loadout, me.slot)];
      q.wname.textContent = W.name.toUpperCase();
      if (W.melee) { q.mag.textContent = '∞'; q.res.textContent = 'MELEE'; q.mag.style.color = '#fff'; q.reload.textContent = ''; }
      else {
        const full = magSize(me.loadout, me.slot);
        q.mag.textContent = String(me.ammo); q.res.textContent = `/ ${me.reserve}`;
        q.mag.style.color = me.ammo <= Math.max(2, full * 0.2) ? 'var(--bad)' : '#fff';
        q.reload.textContent = me.reloadTimer > 0 ? 'RELOADING' : me.ammo === 0 && me.reserve > 0 ? 'PRESS R' : me.reserve === 0 && me.ammo < full * 0.33 ? 'LOW AMMO' : '';
      }
      // weapon slots (1 / 2, mouse wheel, controller Y)
      const sk = `${me.loadout.primary}${me.loadout.secondary}${me.slot}${this.device}`;
      if (sk !== this.slotKey) {
        this.slotKey = sk;
        const key = (i: number) => (this.device === 'pad' ? 'Y' : this.device === 'touch' ? '' : String(i + 1));
        this.html(q.slots, [0, 1].map((i) => `<div class="${i === me.slot ? 'on' : ''}"><span class="k">${key(i)}</span>${WEAPONS[weaponIn(me.loadout, i)].short}</div>`).join(''));
      }
      if (mode.id === 'arsenal') {
        const lvl = Math.min(me.arsenal, ARSENAL_LADDER.length - 1);
        this.html(q.arsenal, `ARSENAL ${lvl + 1}/${ARSENAL_LADDER.length}<div>${ARSENAL_LADDER.map((w, i) => `<i class="${i < lvl ? 'done' : i === lvl ? 'cur' : ''}">${WEAPONS[w].short}</i>`).join('')}</div>`);
      }
      // abilities follow the loadout
      const ak = `${me.loadout.q}${me.loadout.e}`;
      if (ak !== this.abilKey) {
        this.abilKey = ak;
        this.html(q.pvi, ICONS[me.loadout.q]); q.pvn.textContent = ABILITY_INFO[me.loadout.q].name;
        this.html(q.pgi, ICONS[me.loadout.e]); q.pgn.textContent = ABILITY_INFO[me.loadout.e].name;
        q.pwq.className = `power ${me.loadout.q}`; q.pwe.className = `power ${me.loadout.e}`;
        q.pws.style.display = canFuse(me.loadout) ? '' : 'none';
      }
      const cd = (el: string, txt: string, ico: string, remain: number, max: number) => {
        const k = Math.max(0, Math.min(1, remain / max));
        q[el].style.transform = `scaleY(${k})`;
        q[txt].textContent = remain > 0 ? String(Math.ceil(remain)) : '';
        q[ico].classList.toggle('ready', remain <= 0 && me.disrupted <= 0);
      };
      const cm = mode.cooldownMul;
      cd('pvc', 'pvt', 'pv', me.voltCd, POWERS[me.loadout.q].cooldown * cm);
      cd('pgc', 'pgt', 'pg', me.gravityCd, POWERS[me.loadout.e].cooldown * cm);
      cd('psc', 'pst', 'ps', Math.max(me.voltCd, me.gravityCd), POWERS.stormWell.cooldown * cm);
      q.powers.classList.toggle('disrupted', me.disrupted > 0);
      q.disrupt.textContent = me.disrupted > 0 ? `DISRUPTED ${me.disrupted.toFixed(1)}s` : '';
      // crosshair spread follows the weapon rules
      const speed = Math.hypot(me.vel.x, me.vel.z);
      const ads = this.view.adsAmount;
      const spread = (ads > 0.5 ? W.spreadAim : W.spreadHip) + (speed > 1 ? W.spreadMove * Math.min(1, speed / PLAYER.walkSpeed) : 0) + (me.grounded ? 0 : W.spreadAir) + (me.firing && !W.melee ? 1.2 : 0);
      const px = W.melee ? 3 : 4 + spread * 7;
      q.xl.style.left = `${-px - 9}px`; q.xr.style.left = `${px}px`; q.xu.style.top = `${-px - 9}px`; q.xd.style.top = `${px}px`;
      // the sight's own reticle takes over when aiming; the HUD crosshair fades out
      q.xh.style.opacity = me.sprinting ? '0.25' : String(Math.max(0, 1 - ads * 1.6));
    }

    // hit marker
    this.hitT -= dt;
    q.hit.classList.toggle('on', this.hitT > 0);
    q.hit.classList.toggle('kill', this.killHit);
    // damage direction
    this.dmg = this.dmg.filter((x) => (x.t -= dt * 0.8) > 0);
    const camYaw = this.view.camera.rotation.y;
    this.html(q.dmg, this.dmg.map((x) => `<div style="transform:rotate(${-wrapAngle(x.yaw - camYaw)}rad);opacity:${x.t}"></div>`).join(''));
    // kill feed
    this.feed = this.feed.filter((f) => (f.t -= dt) > 0);
    this.html(q.feed, this.feed.map((f) => f.html).join(''));

    // center messages
    if (st.phase === 'loadout') {
      const humans = [...st.players.values()].filter((p) => !p.botControlled);
      this.html(q.center, `<div class="big">${Math.ceil(st.loadoutLeft)}</div><div class="small">LOADOUT PHASE · ${humans.filter((p) => p.ready).length}/${humans.length} READY</div><div class="small">ESC → CHANGE LOADOUT</div>`);
    }
    else if (st.phase === 'warmup') this.html(q.center, `<div class="big">${Math.ceil(st.warmupLeft)}</div><div class="small">MATCH STARTING · NEXUS-09</div>`);
    else if (me && !me.alive && st.phase === 'live') this.html(q.center, `<div class="big">${Math.max(0, me.respawnTimer).toFixed(1)}</div><div class="small">REDEPLOYING</div>${this.centerMsg ? `<div class="small">${esc(this.centerMsg.small)}</div>` : ''}`);
    else if (this.centerMsg && this.centerMsg.t > 0) { this.centerMsg.t -= dt; this.html(q.center, `<div class="big" style="font-size:26px">${esc(this.centerMsg.big)}</div><div class="small">${esc(this.centerMsg.small)}</div>`); }
    else this.html(q.center, '');

    this.updateTags(d, me);
    q.board.classList.toggle('on', showBoard || st.phase === 'ended');
    if (showBoard || st.phase === 'ended') this.html(q.board, scoreboardHtml(d));
  }

  /** Name tags: teammates always; enemies only when actually visible (no wallhacks for humans either). */
  private updateTags(d: MatchDriver, me: ViewPlayer | undefined) {
    const seen = new Set<number>();
    const cam = this.view.camera.position;
    const eye = v3(cam.x, cam.y, cam.z), scr = { x: 0, y: 0 }, tp = v3();
    const myTeam = me ? me.team : -1;
    for (const p of d.state.players.values()) {
      if (!p.alive || p.id === d.localId) continue;
      d.renderPos(p.id, tp);
      const dist = Math.hypot(tp.x - eye.x, tp.y - eye.y, tp.z - eye.z);
      const friendly = p.team === myTeam;
      if (!friendly && myTeam >= 0) {
        if (dist > 40) continue;
        if (p.cloaked && dist > POWERS.shroud.range) continue; // SHROUD hides the tag too
        tp.y += headYOf(p);
        if (!this.world.segmentClear(eye, tp)) continue;
      } else tp.y += headYOf(p);
      tp.y += 0.45;
      if (!this.view.project(tp, scr)) continue;
      seen.add(p.id);
      let el = this.tags.get(p.id);
      if (!el) { el = document.createElement('div'); el.className = 'minitag'; this.q.tags.appendChild(el); this.tags.set(p.id, el); }
      el.className = `minitag t${p.team}`;
      el.style.transform = `translate(${scr.x.toFixed(1)}px, ${scr.y.toFixed(1)}px) translate(-50%, -100%)`;
      el.style.opacity = String(Math.max(0.35, 1 - dist / 60));
      this.html(el, `${esc(p.name)}${p.botControlled ? ' <span class="badge bot">BOT</span>' : ''}<div class="hp"><div style="width:${Math.max(0, p.health)}%"></div></div>`);
    }
    for (const [id, el] of this.tags) if (!seen.has(id)) { el.remove(); this.tags.delete(id); }
  }

  /** Only touch the DOM when the markup actually changed (avoids a re-layout every frame). */
  private htmlCache = new WeakMap<HTMLElement, string>();
  private html(el: HTMLElement, html: string) {
    if (this.htmlCache.get(el) === html) return;
    this.htmlCache.set(el, html);
    el.innerHTML = html;
  }

  dispose() { this.el.remove(); }
}

export function scoreboardHtml(d: MatchDriver): string {
  const st = d.state;
  const res = st.result;
  let html = '';
  if (st.phase === 'ended' && res) {
    const me = st.players.get(d.localId);
    const title = res.winner === -1 ? 'DRAW' : me ? (res.winner === me.team ? 'VICTORY' : 'DEFEAT') : `${TEAM_NAMES[res.winner ?? 0]} WINS`;
    html += `<h3 style="font-size:28px;justify-content:center;color:${title === 'DEFEAT' ? 'var(--bad)' : 'var(--good)'}">${title}</h3><div class="note" style="text-align:center;margin-bottom:10px">${res.reason === 'score' ? 'Elimination target reached' : res.reason === 'arsenal' ? 'Arsenal Run completed with a knife kill' : 'Time expired'} · ${res.scores[0]} - ${res.scores[1]}</div>`;
  }
  for (const team of [0, 1]) {
    const rows = [...st.players.values()].filter((p) => p.team === team).sort((a, b) => b.score - a.score || b.kills - a.kills);
    html += `<h3><span class="t${team}">${TEAM_NAMES[team]} · ${st.scores[team]}</span><span class="comp">${rows.filter((r) => !r.botControlled).length} HUMAN · ${rows.filter((r) => r.botControlled).length} BOT</span></h3>
      <table><tr><th>OPERATOR</th><th>K</th><th>D</th><th>A</th><th>DMG</th><th>SCORE</th></tr>
      ${rows.map((p) => `<tr class="${p.id === d.localId ? 'me' : ''} ${p.alive ? '' : 'dead'}"><td>${esc(p.name)} ${badgeFor(p)}${p.id === d.localId ? ' <span class="badge you">YOU</span>' : ''}${p.botControlled ? ` <span class="note">${p.personality.toUpperCase()} · ${p.difficulty.toUpperCase()}</span>` : ''}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.assists}</td><td>${Math.round(p.damage)}</td><td>${p.score}</td></tr>`).join('')}
      </table>`;
  }
  return html;
}
