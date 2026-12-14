import { PLAYER, TICK_DT } from '../shared/config';
import { mapById } from '../shared/map';
import { lerp, v3, wrapAngle, type Vec3 } from '../shared/math';
import { FIELD_KINDS, PF, PROJ_KINDS, type MatchInfo, type ServerMsg, type Snapshot } from '../shared/net/protocol';
import { MODES } from '../shared/modes';
import { decodeLoadout, encodeLoadout, speedMul, type Loadout } from '../shared/loadout';
import { stepMovement, type MoveBody } from '../shared/sim/movement';
import type { InputCmd } from '../shared/sim/types';
import { World } from '../shared/world/world';
import type { NetClient } from './net/client';
import { newViewPlayer, type ClientMatchState, type MatchDriver } from './state';

const INTERP_DELAY = 0.12; // seconds behind the newest snapshot for remote entities

interface Buffered { time: number; tick: number; players: Map<number, number[]> }

/**
 * Online match: the server is authoritative. Remote players are interpolated
 * between snapshots; the local player's movement is predicted with the shared
 * movement code and reconciled against server acknowledgements.
 */
export class NetDriver implements MatchDriver {
  readonly state: ClientMatchState;
  readonly localId: number;
  readonly online = true;
  private buf: Buffered[] = [];
  private serverTime = 0;
  private recvAt = 0;
  private clock = 0;
  /** Smoothed server-time estimate; jittery packet arrival only nudges it (no jumps). */
  private smoothTime = -1;
  private acc = 0;
  private world: World;
  private body: MoveBody & { ext: Vec3 } = { pos: v3(), vel: v3(), ext: v3(), grounded: true, sprinting: false, aiming: false, crouching: false, crouchT: 0 };
  /** Crouch held in the latest local input (drives our own eye height immediately). */
  private localCrouch = false;
  private pending: InputCmd[] = [];
  private outbox: InputCmd[] = [];
  private visOffset = v3();
  private localAlive = false;
  private unsub: () => void;
  private pingTimer = 0;
  private projBase: Vec3[] = [];
  private seenLocal = false;
  private lookReset: { yaw: number; pitch: number } | null = null;
  /** Weapon slot in effect for the next predicted movement tick (matches the server's ordering). */
  private predSlot = 0;

  /** Returns (once) a look direction the input system should snap to, e.g. after respawning. */
  consumeLookReset(): { yaw: number; pitch: number } | null { const r = this.lookReset; this.lookReset = null; return r; }

  constructor(private net: NetClient, info: MatchInfo, world?: World) {
    this.world = world ?? new World(mapById(info.mapId));
    this.localId = info.you;
    this.state = {
      info, phase: (info.cfg.loadout ?? 0) > 0 ? 'loadout' : 'warmup', timeLeft: info.cfg.timeLimit, warmupLeft: info.cfg.warmup, loadoutLeft: info.cfg.loadout ?? 0, scores: [0, 0],
      players: new Map(), projectiles: [], fields: [], stations: [], events: [], result: null, ping: 0,
    };
    for (const r of info.roster) this.state.players.set(r.id, newViewPlayer(r));
    this.unsub = net.on((m) => this.onMsg(m));
  }

  private onMsg(m: ServerMsg) {
    if (m.t === 'snap') this.onSnap(m.s);
    else if (m.t === 'matchEnd') this.state.result = m.result;
    else if (m.t === 'pong') this.state.ping = Math.round((performance.now() - m.c));
  }

  private onSnap(s: Snapshot) {
    const st = this.state;
    st.phase = s.phase; st.timeLeft = s.timeLeft; st.warmupLeft = s.warmupLeft; st.loadoutLeft = s.loadoutLeft ?? 0; st.scores = s.scores;
    st.stations = s.stations ?? [];
    this.serverTime = s.time; this.recvAt = this.clock;
    const map = new Map<number, number[]>();
    for (const t of s.players) map.set(t[0], t);
    this.buf.push({ time: s.time, tick: s.tick, players: map });
    while (this.buf.length > 30) this.buf.shift();
    for (const t of s.players) {
      const v = st.players.get(t[0]);
      if (!v) continue;
      const f = t[7];
      v.health = t[6]; v.alive = !!(f & PF.alive); v.grounded = !!(f & PF.grounded); v.sprinting = !!(f & PF.sprinting);
      v.crouching = !!(f & PF.crouching);
      v.aiming = !!(f & PF.aiming); v.botControlled = !!(f & PF.botControlled); v.connected = !!(f & PF.connected);
      v.spawnProtect = !!(f & PF.spawnProtect); v.firing = !!(f & PF.firing);
      v.ammo = t[8]; v.reserve = t[9]; v.voltCd = t[10]; v.gravityCd = t[11]; v.disrupted = t[12]; v.reloadTimer = t[13];
      v.vel.x = t[14]; v.vel.y = t[15]; v.vel.z = t[16]; v.respawnTimer = t[19];
      v.loadout = decodeLoadout(t[21], false); v.nextLoadout = decodeLoadout(t[22]); v.slot = t[23] ?? 0; v.cosmetic = t[24] ?? 0; v.arsenal = t[25] ?? 0;
      v.ready = !!(f & PF.ready); v.cloaked = !!(f & PF.cloaked);
      if (t[0] === this.localId) {
        // first sighting / respawn: adopt the server's spawn facing for our local look
        if ((v.alive && !this.localAlive) || !this.seenLocal) this.lookReset = { yaw: t[4], pitch: 0 };
        this.seenLocal = true;
        this.reconcile(t, v.alive);
      }
    }
    if (s.stats) for (const r of s.stats) {
      const v = st.players.get(r[0]); if (!v) continue;
      v.kills = r[1]; v.deaths = r[2]; v.assists = r[3]; v.score = r[4]; v.damage = r[5];
    }
    st.projectiles = s.projectiles.map((p) => ({ id: p[0], kind: PROJ_KINDS[p[1]], team: p[2], pos: v3(p[3], p[4], p[5]), vel: v3(p[6], p[7], p[8]) }));
    this.projBase = s.projectiles.map((p) => v3(p[3], p[4], p[5]));
    st.fields = s.fields.map((f) => ({ id: f[0], kind: FIELD_KINDS[f[1]] ?? 'storm', team: f[2], pos: v3(f[3], f[4], f[5]), radius: f[6], life: f[7], maxLife: f[8] }));
    // kill / hit stats are only sent periodically; keep the scoreboard responsive using events
    for (const e of s.events) {
      st.events.push(e);
      if (e.t === 'kill') {
        const k = st.players.get(e.killer), d = st.players.get(e.victim);
        if (k) { k.kills++; k.score += 100; }
        if (d) d.deaths++;
      }
    }
  }

  private reconcile(t: number[], alive: boolean) {
    const b = this.body;
    const before = v3(b.pos.x, b.pos.y, b.pos.z);
    const ack = t[20];
    b.pos.x = t[1]; b.pos.y = t[2]; b.pos.z = t[3];
    b.vel.x = t[14]; b.vel.y = t[15]; b.vel.z = t[16]; b.ext.x = t[17]; b.ext.z = t[18];
    b.grounded = !!(t[7] & PF.grounded);
    this.predSlot = t[23] ?? 0;
    this.pending = this.pending.filter((c) => c.seq > ack);
    const wasAlive = this.localAlive;
    this.localAlive = alive;
    if (alive && this.movable()) for (const c of this.pending) this.predict(c);
    // smooth small corrections, snap large ones (respawn / big pull)
    if (wasAlive && alive) {
      const dx = before.x - b.pos.x, dy = before.y - b.pos.y, dz = before.z - b.pos.z;
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < 2.5) { this.visOffset.x += dx; this.visOffset.y += dy; this.visOffset.z += dz; }
      else { this.visOffset.x = this.visOffset.y = this.visOffset.z = 0; }
    } else { this.visOffset.x = this.visOffset.y = this.visOffset.z = 0; }
  }

  /** Movement is frozen during loadout selection, the countdown and after the end. */
  private movable() { const ph = this.state.phase; return ph === 'live'; }

  private predict(c: InputCmd) {
    const b = this.body;
    const me = this.state.players.get(this.localId);
    // the server moves with the slot held at the start of the tick, then applies the switch
    stepMovement(b, c, TICK_DT, this.world, true, b.ext, me ? speedMul(me.loadout, this.predSlot) : 1, (MODES[this.state.info.cfg.mode] ?? MODES.clash).gravityMul);
    this.predSlot = c.slot === 1 ? 1 : 0;
    const decay = Math.exp(-5 * TICK_DT);
    b.ext.x *= decay; b.ext.z *= decay;
  }

  update(dt: number, sample: () => InputCmd | null) {
    this.clock += dt;
    const est = this.serverTime + (this.clock - this.recvAt);
    if (this.smoothTime < 0 || Math.abs(est - this.smoothTime) > 0.25) this.smoothTime = est;
    else this.smoothTime += dt + (est - this.smoothTime) * Math.min(1, dt * 2);
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= TICK_DT) {
      this.acc -= TICK_DT;
      const c = sample();
      if (c && this.localId >= 0) {
        c.viewTick = Math.round(this.renderTime() / TICK_DT);
        this.localCrouch = !!c.crouch && this.localAlive && this.movable();
        this.pending.push(c);
        if (this.pending.length > 120) this.pending.shift();
        this.outbox.push(c);
        if (this.localAlive && this.movable()) this.predict(c);
      }
    }
    if (this.outbox.length) { this.net.send({ t: 'input', cmds: this.outbox }); this.outbox = []; }
    const k = Math.exp(-dt * 12);
    this.visOffset.x *= k; this.visOffset.y *= k; this.visOffset.z *= k;
    this.pingTimer -= dt;
    if (this.pingTimer <= 0) { this.pingTimer = 2; this.net.send({ t: 'ping', c: performance.now() }); }
    // crouch blends: ours follows our own input at once, everyone else's follows the snapshots
    const cs = dt / PLAYER.crouchTime;
    for (const v of this.state.players.values()) {
      const want = (v.id === this.localId ? this.localCrouch : v.crouching) && v.alive;
      if (v.id === this.localId) v.crouching = want;
      v.crouchT = want ? Math.min(1, v.crouchT + cs) : Math.max(0, v.crouchT - cs);
    }
    this.interpolate();
  }

  private renderTime(): number { return (this.smoothTime < 0 ? this.serverTime + (this.clock - this.recvAt) : this.smoothTime) - INTERP_DELAY; }

  private interpolate() {
    const rt = this.renderTime();
    let a: Buffered | null = null, b: Buffered | null = null;
    for (let i = this.buf.length - 1; i >= 0; i--) {
      if (this.buf[i].time <= rt) { a = this.buf[i]; b = this.buf[i + 1] ?? null; break; }
    }
    if (!a) a = this.buf[0] ?? null;
    if (!a) return;
    const alpha = b ? Math.min(1, Math.max(0, (rt - a.time) / (b.time - a.time))) : 0;
    for (const v of this.state.players.values()) {
      if (v.id === this.localId) continue;
      const ta = a.players.get(v.id), tb = b?.players.get(v.id);
      if (!ta) continue;
      if (tb && Math.abs(ta[1] - tb[1]) + Math.abs(ta[3] - tb[3]) < 4) {
        v.pos.x = lerp(ta[1], tb[1], alpha); v.pos.y = lerp(ta[2], tb[2], alpha); v.pos.z = lerp(ta[3], tb[3], alpha);
        v.yaw = ta[4] + wrapAngle(tb[4] - ta[4]) * alpha; v.pitch = lerp(ta[5], tb[5], alpha);
      } else { v.pos.x = ta[1]; v.pos.y = ta[2]; v.pos.z = ta[3]; v.yaw = ta[4]; v.pitch = ta[5]; }
    }
    const me = this.state.players.get(this.localId);
    if (me) { me.pos.x = this.body.pos.x; me.pos.y = this.body.pos.y; me.pos.z = this.body.pos.z; }
    // extrapolate projectiles slightly so they move smoothly between snapshots
    const since = Math.min(0.1, this.clock - this.recvAt);
    this.state.projectiles.forEach((p, i) => {
      const b = this.projBase[i]; if (!b) return;
      p.pos.x = b.x + p.vel.x * since; p.pos.y = b.y + p.vel.y * since; p.pos.z = b.z + p.vel.z * since;
    });
  }

  renderPos(id: number, out: Vec3): Vec3 {
    const v = this.state.players.get(id);
    if (!v) return out;
    out.x = v.pos.x; out.y = v.pos.y; out.z = v.pos.z;
    if (id === this.localId) { out.x += this.visOffset.x; out.y += this.visOffset.y; out.z += this.visOffset.z; }
    return out;
  }

  /** Local player's own look direction comes from local input, not the server echo. */
  setLocalLook(yaw: number, pitch: number) {
    const me = this.state.players.get(this.localId);
    if (me) { me.yaw = yaw; me.pitch = pitch; }
  }

  setLoadout(l: Loadout, cosmetic?: number) { this.net.send({ t: 'loadout', code: encodeLoadout(l), cos: cosmetic }); }
  setReady(ready: boolean) { this.net.send({ t: 'ready', ready }); }

  leave() {
    this.net.send({ t: 'leaveMatch' });
    this.unsub();
  }
}
