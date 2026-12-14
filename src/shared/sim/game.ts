import { AMMO_STATION, PLAYER, POWERS, TICK_DT } from '../config';
import { canFuse, DEFAULT_LOADOUT, drawTime, magSize, regenDelay, reloadTime, sanitizeLoadout, speedMul, weaponIn, WEAPONS, type Loadout, type WeaponSpec } from '../loadout';
import type { MapDef } from '../map/types';
import { clamp, dist3, localToWorldMove, norm3, raySphere, rayCylinderY, v3, viewDir, type Vec3 } from '../math';
import { NavGrid } from '../nav/navgrid';
import { ARSENAL_LADDER, MODES, type ModeDef } from '../modes';
import { Rng } from '../rng';
import { decodeCosmetic, encodeCosmetic } from '../cosmetics';
import { World } from '../world/world';
import { bodyTopOf, crouchDrop, eyeHeightOf, headYOf, stepMovement } from './movement';
import { TeamClash, type TeamClashConfig } from './teamclash';
import {
  emptyInput, type ControllerKind, type Difficulty, type Field, type GameEvent, type InputCmd,
  type Personality, type Player, type Projectile, type ProjectileKind,
} from './types';

export interface AddPlayerOpts {
  name: string;
  team: number;
  controller: ControllerKind;
  personality?: Personality;
  difficulty?: Difficulty;
  loadout?: Loadout;
  cosmetic?: number;
}

const HISTORY = 32; // ticks of position history for lag compensation (~1s)
const MAX_REWIND = 9; // ticks (~300ms)

/**
 * Authoritative game simulation. Runs identically on the dedicated server and
 * in the browser for offline practice. It never trusts the controller: humans
 * and bots only submit InputCmds and every rule (ammo, reload, cooldowns,
 * damage, line of sight) is enforced here.
 */
export class Game {
  readonly world: World;
  private _nav: NavGrid | null = null;
  readonly rng: Rng;
  readonly mode: TeamClash;
  /** Mode rule set (gravity, cooldown and win-condition modifiers). */
  readonly rules: ModeDef;
  players: Player[] = [];
  projectiles: Projectile[] = [];
  fields: Field[] = [];
  events: GameEvent[] = [];
  tick = 0;
  time = 0;
  stationCd: number[];
  private nextId = 1;
  private history = new Map<number, Float32Array>();
  /** Diagnostic counters used by tests. */
  readonly diag = { friendlyDamageAttempts: 0, shotsThroughWalls: 0 };

  constructor(readonly map: MapDef, cfg: TeamClashConfig, seed = 1, nav?: NavGrid) {
    this.world = nav ? nav.world : new World(map);
    if (nav) this._nav = nav;
    this.rng = new Rng(seed);
    this.mode = new TeamClash(cfg);
    this.rules = MODES[cfg.mode] ?? MODES.clash;
    this.stationCd = map.ammoStations.map(() => 0);
  }

  /** Navigation grid (built lazily: only needed when bots are present). */
  get nav(): NavGrid {
    if (!this._nav) this._nav = new NavGrid(this.world);
    return this._nav;
  }

  // ------------------------------------------------------------------ players
  addPlayer(o: AddPlayerOpts): Player {
    const p: Player = {
      id: this.nextId++, name: o.name, team: o.team,
      controller: o.controller, isBotSlot: o.controller === 'bot',
      humanName: o.controller === 'human' ? o.name : undefined,
      connected: true,
      personality: o.personality ?? 'assault', difficulty: o.difficulty ?? 'normal',
      loadout: { ...(o.loadout ?? DEFAULT_LOADOUT) }, nextLoadout: { ...(o.loadout ?? DEFAULT_LOADOUT) }, ready: o.controller === 'bot', arsenal: 0, cosmetic: o.cosmetic ?? 0,
      pos: v3(), vel: v3(), ext: v3(), yaw: 0, pitch: 0,
      grounded: true, sprinting: false, aiming: false, crouching: false, crouchT: 0,
      health: PLAYER.maxHealth, alive: false, respawnTimer: 0, spawnProtect: 0,
      lastDamageTime: -99, lastAttacker: -1, recentAttackers: new Map(),
      weapon: null as unknown as Player['weapon'], weapons: [newWeapon(), newWeapon()], slot: 0,
      powers: { voltCd: 0, gravityCd: 0, disruptedFor: 0, cloakFor: 0 },
      stats: { kills: 0, deaths: 0, assists: 0, damage: 0, shots: 0, hits: 0, voltUsed: 0, gravityUsed: 0, stormUsed: 0, dashUsed: 0, mendUsed: 0, mineUsed: 0, shroudUsed: 0, score: 0 },
      input: emptyInput(), prevInput: emptyInput(), lastProcessedSeq: 0,
    };
    p.weapon = p.weapons[0];
    this.players.push(p);
    this.history.set(p.id, new Float32Array(HISTORY * 4));
    this.spawn(p);
    return p;
  }

  removePlayer(id: number) {
    this.players = this.players.filter((p) => p.id !== id);
    this.history.delete(id);
  }

  get(id: number): Player | undefined {
    for (const p of this.players) if (p.id === id) return p;
    return undefined;
  }

  /** Switch who drives a slot (disconnect takeover / reconnect). Never creates a new player. */
  setController(id: number, kind: ControllerKind, connected = kind === 'human') {
    const p = this.get(id);
    if (!p || p.controller === kind) { if (p) p.connected = connected; return; }
    p.controller = kind;
    p.connected = connected;
    p.input = emptyInput();
    p.input.yaw = p.yaw; p.input.pitch = p.pitch;
    this.events.push({ t: 'takeover', id, by: kind });
  }

  /**
   * Choose a loadout. During the loadout phase it applies immediately (players are frozen at
   * spawn); otherwise it takes effect at the next respawn.
   */
  setLoadout(id: number, l: Loadout) {
    const p = this.get(id);
    if (!p) return;
    p.nextLoadout = sanitizeLoadout(l);
    if (this.mode.phase === 'loadout' || this.mode.phase === 'warmup') this.equip(p);
  }

  /** Visual-only cosmetics (weapon skin, armour, appearance). */
  setCosmetic(id: number, code: number) {
    const p = this.get(id);
    if (p) { const c = decodeCosmetic(code); p.cosmetic = encodeCosmetic(c.skin, c.armor, c.look); }
  }

  /** Mark a player ready during the loadout phase. */
  setReady(id: number, ready = true) {
    const p = this.get(id);
    if (p) p.ready = ready;
  }

  /** Humans still choosing a loadout block the countdown; bots and disconnected slots never do. */
  private allReady(): boolean {
    for (const p of this.players) if (p.controller === 'human' && p.connected && !p.ready) return false;
    return true;
  }

  private equip(p: Player) {
    p.loadout = { ...p.nextLoadout };
    if (this.rules.id === 'arsenal') {
      // the ladder decides the gun; abilities and gear stay the player's choice
      p.loadout.primary = ARSENAL_LADDER[Math.min(p.arsenal, ARSENAL_LADDER.length - 1)];
      p.loadout.secondary = 'knife';
    }
    for (const slot of [0, 1]) {
      const w = p.weapons[slot];
      w.ammo = magSize(p.loadout, slot); w.reserve = WEAPONS[weaponIn(p.loadout, slot)].reserveAmmo;
      w.reloadTimer = 0; w.bloom = 0; w.fireTimer = 0; w.latched = false; w.burstLeft = 0;
    }
    p.slot = 0;
    p.weapon = p.weapons[0];
  }

  /** The weapon the player is holding right now. */
  activeWeapon(p: Player): WeaponSpec { return WEAPONS[weaponIn(p.loadout, p.slot)]; }

  /** Switching weapons cancels a reload and costs the new weapon's draw time. */
  private selectSlot(p: Player, inp: InputCmd) {
    const want = inp.slot === 1 ? 1 : 0;
    if (want === p.slot) return;
    p.weapon.reloadTimer = 0; p.weapon.burstLeft = 0;
    p.slot = want;
    p.weapon = p.weapons[want];
    p.weapon.fireTimer = Math.max(p.weapon.fireTimer, drawTime(p.loadout, want));
    p.weapon.latched = true; // a held trigger does not fire the freshly drawn weapon
    this.events.push({ t: 'swap', id: p.id, slot: want });
  }

  setInput(id: number, cmd: InputCmd) {
    const p = this.get(id);
    if (!p) return;
    if (cmd.seq < p.input.seq && p.controller === 'human') return; // stale
    p.input = cmd;
  }

  // ------------------------------------------------------------------ main loop
  step(): void {
    const dt = TICK_DT;
    this.events.length = 0;
    this.tick++;
    this.time += dt;

    if (this.mode.phase === 'loadout' && this.allReady()) this.mode.skipLoadout();
    const change = this.mode.update(dt);
    if (change === 'ended' && this.rules.id === 'arsenal') {
      // time ran out: the team whose best player got furthest up the ladder wins (eliminations break ties)
      const best = [0, 1].map((t) => Math.max(0, ...this.players.filter((p) => p.team === t).map((p) => p.arsenal)));
      if (best[0] !== best[1]) this.mode.winner = best[0] > best[1] ? 0 : 1;
    }
    if (change) this.events.push({ t: 'match', phase: change });
    const live = this.mode.phase === 'live';
    const frozen = this.mode.phase === 'warmup' || this.mode.phase === 'loadout';

    for (const p of this.players) {
      if (!p.alive) {
        if (this.mode.phase !== 'ended') {
          p.respawnTimer -= dt;
          if (p.respawnTimer <= 0) this.spawn(p);
        }
        continue;
      }
      const inp = p.input;
      p.yaw = inp.yaw;
      p.pitch = clamp(inp.pitch, -1.45, 1.45);
      if (this.mode.phase === 'ended') continue;
      if (frozen) { p.prevInput = inp; continue; }

      stepMovement(p, inp, dt, this.world, true, p.ext, speedMul(p.loadout, p.slot), this.rules.gravityMul);
      const decay = Math.exp(-5 * dt);
      p.ext.x *= decay; p.ext.z *= decay;
      if (p.sprinting && p.grounded && this.tick % (p.loadout.gear === 'stride' ? 16 : 8) === 0) {
        this.events.push({ t: 'sound', kind: 'footstep', pos: v3(p.pos.x, p.pos.y, p.pos.z), src: p.id, team: p.team });
      }
      if (p.spawnProtect > 0) p.spawnProtect -= dt;

      this.updateWeapon(p, inp, dt, live);
      this.updatePowers(p, inp, dt, live);

      // regeneration
      if (this.time - p.lastDamageTime > regenDelay(p.loadout, PLAYER.regenDelay) && p.health < PLAYER.maxHealth) {
        p.health = Math.min(PLAYER.maxHealth, p.health + PLAYER.regenRate * dt);
      }
      // hazards and falling out of the world
      for (const hz of this.map.hazards) {
        if (p.pos.y >= hz.yMin && p.pos.y <= hz.yMax && Math.hypot(p.pos.x - hz.center.x, p.pos.z - hz.center.z) < hz.radius) {
          this.damage(p, hz.dps * dt, -1, false, 'plasma');
        }
      }
      if (p.alive && p.pos.y < this.map.killY) this.damage(p, 999, -1, false, 'fall');
      if (p.alive) this.useAmmoStation(p);
      p.prevInput = inp;
    }

    this.updateProjectiles(dt);
    this.updateFields(dt);
    for (let i = 0; i < this.stationCd.length; i++) if (this.stationCd[i] > 0) this.stationCd[i] -= dt;
    this.recordHistory();
  }

  // ------------------------------------------------------------------ weapon
  private updateWeapon(p: Player, inp: InputCmd, dt: number, live: boolean) {
    this.selectSlot(p, inp);
    const w = p.weapon, W = this.activeWeapon(p), mag = magSize(p.loadout, p.slot);
    // the holstered weapon's timers keep running (no reload while holstered: it was cancelled)
    const other = p.weapons[1 - p.slot];
    if (other.fireTimer > 0) other.fireTimer -= dt;
    if (w.fireTimer > 0) w.fireTimer -= dt;
    if (!inp.fire) w.latched = false;
    w.bloom = Math.max(0, w.bloom - W.spreadRecovery * dt);
    if (W.melee) { this.updateMelee(p, inp, live, W); return; }
    if (w.reloadTimer > 0) {
      w.reloadTimer -= dt;
      if (w.reloadTimer <= 0) {
        const take = Math.min(mag - w.ammo, w.reserve);
        w.ammo += take; w.reserve -= take; w.reloadTimer = 0;
      }
      return;
    }
    const wantsReload = (inp.reload && !p.prevInput.reload) || (inp.fire && w.ammo === 0 && w.burstLeft === 0);
    if (wantsReload && w.ammo < mag && w.reserve > 0) {
      w.reloadTimer = reloadTime(p.loadout, p.slot);
      w.burstLeft = 0;
      this.events.push({ t: 'reload', id: p.id });
      return;
    }
    if (w.fireTimer > 0 || w.ammo <= 0 || p.sprinting) { if (w.ammo <= 0) w.burstLeft = 0; return; }
    if (w.burstLeft > 0) {
      // remaining rounds of a burst fire automatically
      w.burstLeft--;
    } else {
      if (!inp.fire) return;
      // semi-automatic / burst weapons need a fresh trigger press (a press during the
      // cooldown is kept and fires as soon as the weapon is ready)
      if (W.semiAuto && w.latched) return;
      w.latched = true;
      w.burstLeft = W.burst - 1;
    }
    w.fireTimer += w.burstLeft > 0 ? W.burstGap : W.fireInterval;
    if (w.fireTimer < 0) w.fireTimer = 0;
    w.ammo--;
    this.breakCloak(p);
    p.spawnProtect = 0;
    const speed = Math.hypot(p.vel.x, p.vel.z);
    let spread = (inp.aim ? W.spreadAim : W.spreadHip) + w.bloom;
    if (speed > 1) spread += W.spreadMove * Math.min(1, speed / PLAYER.walkSpeed) * (inp.aim ? 0.5 : 1);
    if (!p.grounded) spread += W.spreadAir;
    else if (p.crouchT >= 1) spread *= PLAYER.crouchSpread; // braced: tighter grouping
    w.bloom = Math.min(W.spreadMax, w.bloom + W.spreadPerShot);
    const eye = v3(p.pos.x, p.pos.y + eyeHeightOf(p), p.pos.z);
    // pellets share one lag-compensation rewind and are validated independently
    for (let i = 0; i < W.pellets; i++) {
      const dir = viewDir(v3(), p.yaw, p.pitch);
      this.applySpread(dir, spread * (Math.PI / 180));
      p.stats.shots++;
      this.hitscan(p, eye, dir, inp.viewTick, live, W);
    }
    this.events.push({ t: 'sound', kind: 'gunshot', pos: eye, src: p.id, team: p.team });
  }

  /** Knife: hold to keep slashing. Short range, slightly forgiving hit volume, no ammo. */
  private updateMelee(p: Player, inp: InputCmd, live: boolean, W: WeaponSpec) {
    const w = p.weapon;
    if (!inp.fire || w.fireTimer > 0 || p.sprinting) return;
    w.fireTimer += W.fireInterval;
    if (w.fireTimer < 0) w.fireTimer = 0;
    this.breakCloak(p);
    p.spawnProtect = 0;
    p.stats.shots++;
    const eye = v3(p.pos.x, p.pos.y + eyeHeightOf(p), p.pos.z);
    this.hitscan(p, eye, viewDir(v3(), p.yaw, p.pitch), inp.viewTick, live, W, 0.3);
  }

  private applySpread(dir: Vec3, spreadRad: number) {
    // random point in a cone (uniform disc)
    const a = this.rng.next() * Math.PI * 2;
    const r = Math.sqrt(this.rng.next()) * Math.tan(spreadRad);
    // build an orthonormal basis around dir
    const up = Math.abs(dir.y) < 0.99 ? v3(0, 1, 0) : v3(1, 0, 0);
    const rx = dir.y * up.z - dir.z * up.y, ry = dir.z * up.x - dir.x * up.z, rz = dir.x * up.y - dir.y * up.x;
    const rl = Math.hypot(rx, ry, rz);
    const ux = (ry * dir.z - rz * dir.y) / rl, uy = (rz * dir.x - rx * dir.z) / rl, uz = (rx * dir.y - ry * dir.x) / rl;
    dir.x += (rx / rl) * Math.cos(a) * r + ux * Math.sin(a) * r;
    dir.y += (ry / rl) * Math.cos(a) * r + uy * Math.sin(a) * r;
    dir.z += (rz / rl) * Math.cos(a) * r + uz * Math.sin(a) * r;
    norm3(dir, dir);
  }

  /** Server-side hit validation for an instant shot. */
  private hitscan(p: Player, eye: Vec3, dir: Vec3, viewTick: number | undefined, live: boolean, W: WeaponSpec, pad = 0) {
    const wallDist = this.world.raycast(eye, dir, W.range);
    let best = wallDist, target: Player | null = null, head = false;
    const rewind = p.controller === 'human' && viewTick !== undefined
      ? clamp(this.tick - viewTick, 0, MAX_REWIND) : 0;
    const tmp = v3();
    for (const o of this.players) {
      if (o === p || !o.alive || o.team === p.team) continue;
      const op = rewind > 0 ? this.historyPos(o.id, this.tick - rewind, tmp) ?? o.pos : o.pos;
      const th = raySphere(eye, dir, op.x, op.y + headYOf(o), op.z, PLAYER.headRadius + pad, best);
      if (th >= 0 && th < best) { best = th; target = o; head = true; }
      const tb = rayCylinderY(eye, dir, op.x, op.z, op.y, op.y + bodyTopOf(o), PLAYER.bodyRadius + pad, best);
      if (tb >= 0 && tb < best) { best = tb; target = o; head = false; }
    }
    const end = v3(eye.x + dir.x * best, eye.y + dir.y * best, eye.z + dir.z * best);
    this.events.push({ t: 'shot', id: p.id, from: eye, to: end, hit: target ? target.id : -1 });
    if (target && live) {
      // defensive: the hit must be in front of the first wall
      if (best > wallDist + 1e-3) { this.diag.shotsThroughWalls++; return; }
      let dmg = W.damage;
      if (best > W.falloffStart) {
        const t = clamp((best - W.falloffStart) / (W.falloffEnd - W.falloffStart), 0, 1);
        dmg *= 1 - (1 - W.falloffMin) * t;
      }
      if (head) dmg *= W.headMultiplier;
      p.stats.hits++;
      this.damage(target, dmg, p.id, head, W.id);
    }
  }

  // ------------------------------------------------------------------ powers
  private updatePowers(p: Player, inp: InputCmd, dt: number, live: boolean) {
    const pw = p.powers;
    if (pw.voltCd > 0) pw.voltCd = Math.max(0, pw.voltCd - dt);
    if (pw.gravityCd > 0) pw.gravityCd = Math.max(0, pw.gravityCd - dt);
    if (pw.disruptedFor > 0) pw.disruptedFor = Math.max(0, pw.disruptedFor - dt);
    if (pw.cloakFor > 0) pw.cloakFor = Math.max(0, pw.cloakFor - dt);
    if (!live || pw.disruptedFor > 0) return;
    const voltPress = inp.volt && !p.prevInput.volt;
    const gravPress = inp.gravity && !p.prevInput.gravity;
    const fusePress = (inp.fuse && !p.prevInput.fuse) || (voltPress && gravPress);
    const L = p.loadout;
    if (fusePress && canFuse(L)) {
      if (pw.voltCd <= 0 && pw.gravityCd <= 0) {
        this.cast(p, 'storm');
        pw.voltCd = POWERS.stormWell.cooldown * this.rules.cooldownMul; pw.gravityCd = POWERS.stormWell.cooldown * this.rules.cooldownMul;
        p.stats.stormUsed++;
      }
      return;
    }
    if (voltPress && pw.voltCd <= 0) {
      if (L.q === 'volt') { this.cast(p, 'volt'); pw.voltCd = POWERS.volt.cooldown * this.rules.cooldownMul; p.stats.voltUsed++; }
      else if (L.q === 'dash') { this.dash(p); pw.voltCd = POWERS.dash.cooldown * this.rules.cooldownMul; p.stats.dashUsed++; }
      else { this.cast(p, 'mine'); pw.voltCd = POWERS.mine.cooldown * this.rules.cooldownMul; p.stats.mineUsed++; }
    }
    if (gravPress && pw.gravityCd <= 0) {
      if (L.e === 'gravity') { this.cast(p, 'gravity'); pw.gravityCd = POWERS.gravity.cooldown * this.rules.cooldownMul; p.stats.gravityUsed++; }
      else if (L.e === 'mend') { this.mend(p); pw.gravityCd = POWERS.mend.cooldown * this.rules.cooldownMul; p.stats.mendUsed++; }
      else {
        pw.cloakFor = POWERS.shroud.duration; pw.gravityCd = POWERS.shroud.cooldown * this.rules.cooldownMul; p.stats.shroudUsed++;
        this.events.push({ t: 'ability', id: p.id, kind: 'shroud', pos: v3(p.pos.x, p.pos.y, p.pos.z) });
      }
    }
  }

  /** PHASE DASH: burst along the movement input (forward if standing still). */
  private dash(p: Player) {
    const inp = p.input;
    let mx = inp.moveX, mz = inp.moveZ;
    if (Math.hypot(mx, mz) < 0.2) { mx = 0; mz = 1; }
    const l = Math.hypot(mx, mz); mx /= l; mz /= l;
    const w = localToWorldMove(p.yaw, mx, mz, { x: 0, z: 0 });
    p.ext.x = w.x * POWERS.dash.impulse; p.ext.z = w.z * POWERS.dash.impulse;
    p.spawnProtect = 0;
    this.events.push({ t: 'ability', id: p.id, kind: 'dash', pos: v3(p.pos.x, p.pos.y, p.pos.z) });
  }

  /** Attacking reveals a shrouded player. */
  private breakCloak(p: Player) { p.powers.cloakFor = 0; }

  /** Is this player hidden by SHROUD from an observer `dist` metres away? */
  concealed(p: Player, dist: number): boolean { return p.powers.cloakFor > 0 && dist > POWERS.shroud.range; }

  /** MEND: instant heal for the caster and teammates within range (line of sight not required). */
  private mend(p: Player) {
    const M = POWERS.mend;
    for (const o of this.players) {
      if (!o.alive || o.team !== p.team) continue;
      if (o !== p && dist3(o.pos, p.pos) > M.radius) continue;
      o.health = Math.min(PLAYER.maxHealth, o.health + M.heal);
    }
    this.events.push({ t: 'ability', id: p.id, kind: 'mend', pos: v3(p.pos.x, p.pos.y, p.pos.z) });
  }

  private cast(p: Player, kind: ProjectileKind) {
    const def = kind === 'volt' ? POWERS.volt : kind === 'gravity' ? POWERS.gravity : kind === 'mine' ? POWERS.mine : POWERS.stormWell;
    this.breakCloak(p);
    const dir = viewDir(v3(), p.yaw, p.pitch);
    const eye = v3(p.pos.x, p.pos.y + eyeHeightOf(p) - 0.15, p.pos.z);
    // spawn slightly in front, but never inside a wall
    const free = Math.min(0.6, this.world.raycast(eye, dir, 0.6) - 0.05);
    const pos = v3(eye.x + dir.x * free, eye.y + dir.y * free, eye.z + dir.z * free);
    const pr: Projectile = { id: this.nextId++, kind, owner: p.id, team: p.team, pos, vel: v3(dir.x * def.speed, dir.y * def.speed, dir.z * def.speed), life: def.life };
    this.projectiles.push(pr);
    p.spawnProtect = 0;
    this.events.push({ t: 'cast', id: p.id, kind, pos: v3(pos.x, pos.y, pos.z) });
  }

  private updateProjectiles(dt: number) {
    const keep: Projectile[] = [];
    const dir = v3();
    for (const pr of this.projectiles) {
      pr.life -= dt;
      const speed = Math.hypot(pr.vel.x, pr.vel.y, pr.vel.z);
      const stepLen = speed * dt;
      norm3(dir, pr.vel);
      const radius = pr.kind === 'volt' ? POWERS.volt.radius : pr.kind === 'gravity' ? POWERS.gravity.radius : pr.kind === 'mine' ? POWERS.mine.radius : POWERS.stormWell.radius;
      // mines arc: thrown projectiles fall
      if (pr.kind === 'mine') pr.vel.y -= PLAYER.gravity * dt;
      const wall = this.world.raycast(pr.pos, dir, stepLen);
      // direct hit on an enemy (closest approach along the segment)
      let hitP: Player | null = null, hitT = wall;
      for (const o of this.players) {
        if (!o.alive || o.team === pr.team) continue;
        const t = segCapsuleT(pr.pos, dir, hitT, o.pos, PLAYER.bodyRadius + radius, 1.5 - crouchDrop(o));
        if (t >= 0 && t < hitT) { hitT = t; hitP = o; }
      }
      const travel = hitP ? hitT : Math.min(wall, stepLen);
      pr.pos.x += dir.x * travel; pr.pos.y += dir.y * travel; pr.pos.z += dir.z * travel;
      const hitWall = wall < stepLen && !hitP;
      if (hitP || hitWall || pr.life <= 0) {
        // back off from the surface so fields do not spawn inside geometry
        if (hitWall) { pr.pos.x -= dir.x * 0.3; pr.pos.y -= dir.y * 0.3; pr.pos.z -= dir.z * 0.3; }
        this.detonate(pr, hitP);
      } else keep.push(pr);
    }
    this.projectiles = keep;
  }

  private detonate(pr: Projectile, direct: Player | null) {
    const live = this.mode.live;
    const pos = v3(pr.pos.x, pr.pos.y, pr.pos.z);
    if (pr.kind === 'mine') { this.placeMine(pr, pos); return; }
    this.events.push({ t: 'burst', kind: pr.kind, pos, owner: pr.owner });
    this.events.push({ t: 'sound', kind: 'explosion', pos, src: pr.owner, team: pr.team });
    if (!live) return;
    if (pr.kind === 'volt') {
      const V = POWERS.volt;
      if (direct) {
        this.damage(direct, V.directDamage, pr.owner, false, 'volt');
        if (direct.alive) { direct.powers.disruptedFor = V.disruptTime; this.events.push({ t: 'disrupt', target: direct.id }); }
      }
      for (const o of this.enemiesInRadius(pos, V.splashRadius, pr.team)) {
        if (o === direct) continue;
        const d = dist3(pos, this.center(o));
        this.damage(o, V.splashDamage * (1 - 0.5 * d / V.splashRadius), pr.owner, false, 'volt');
      }
    } else if (pr.kind === 'gravity') {
      const G = POWERS.gravity;
      for (const o of this.enemiesInRadius(pos, G.pullRadius, pr.team)) this.damage(o, G.damage, pr.owner, false, 'gravity');
      this.fields.push({ id: this.nextId++, kind: 'gravity', owner: pr.owner, team: pr.team, pos, radius: G.pullRadius, life: G.pullDuration, maxLife: G.pullDuration, chainTimer: 0 });
    } else {
      const S = POWERS.stormWell;
      this.fields.push({ id: this.nextId++, kind: 'storm', owner: pr.owner, team: pr.team, pos, radius: S.fieldRadius, life: S.duration, maxLife: S.duration, chainTimer: 0.15 });
    }
  }

  /** The thrown mine settles on the ground below where it stopped. */
  private placeMine(pr: Projectile, pos: Vec3) {
    const M = POWERS.mine;
    const g = this.world.groundHeight(pos.x, pos.z, 0.1, pos.y + 0.3);
    if (Number.isFinite(g) && g > pos.y - 6) pos.y = g + 0.05;
    const mine: Field = { id: this.nextId++, kind: 'mine', owner: pr.owner, team: pr.team, pos, radius: M.trigger, life: M.lifetime, maxLife: M.lifetime, chainTimer: M.armTime };
    // keep at most maxPerPlayer mines per owner (oldest removed)
    const mine0 = this.fields.filter((f) => f.kind === 'mine' && f.owner === pr.owner);
    if (mine0.length >= M.maxPerPlayer) this.fields = this.fields.filter((f) => f !== mine0[0]);
    this.fields.push(mine);
  }

  private updateMine(f: Field, dt: number): boolean {
    const M = POWERS.mine;
    if (f.chainTimer > 0) { f.chainTimer -= dt; return f.life > 0; } // arming
    if (!this.mode.live) return f.life > 0;
    const trig = v3(f.pos.x, f.pos.y + 0.3, f.pos.z);
    if (this.enemiesInRadius(trig, M.trigger + 1, f.team).some((o) => Math.hypot(o.pos.x - f.pos.x, o.pos.z - f.pos.z) < M.trigger && Math.abs(o.pos.y - f.pos.y) < 1.6)) {
      this.events.push({ t: 'burst', kind: 'mine', pos: trig, owner: f.owner });
      this.events.push({ t: 'sound', kind: 'explosion', pos: trig, src: f.owner, team: f.team });
      for (const o of this.enemiesInRadius(trig, M.blastRadius, f.team)) {
        const d = dist3(trig, this.center(o));
        this.damage(o, M.damage - (M.damage - M.minDamage) * Math.min(1, d / M.blastRadius), f.owner, false, 'mine');
      }
      return false;
    }
    return f.life > 0;
  }

  private updateFields(dt: number) {
    const keep: Field[] = [];
    for (const f of this.fields) {
      f.life -= dt;
      if (f.kind === 'mine') { if (this.updateMine(f, dt)) keep.push(f); continue; }
      const strength = f.kind === 'gravity' ? POWERS.gravity.pullStrength : POWERS.stormWell.pullStrength;
      const inside = this.enemiesInRadius(f.pos, f.radius, f.team);
      for (const o of inside) {
        const dx = f.pos.x - o.pos.x, dz = f.pos.z - o.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.6) { o.ext.x *= 0.5; o.ext.z *= 0.5; continue; }
        const k = strength * (0.35 + 0.65 * (1 - d / f.radius)) * dt * 6;
        o.ext.x += (dx / d) * k; o.ext.z += (dz / d) * k;
        const cap = f.kind === 'gravity' ? 9 : 5;
        const el = Math.hypot(o.ext.x, o.ext.z);
        if (el > cap) { o.ext.x *= cap / el; o.ext.z *= cap / el; }
      }
      if (f.kind === 'storm' && this.mode.live) {
        f.chainTimer -= dt;
        if (f.chainTimer <= 0) {
          f.chainTimer += POWERS.stormWell.chainInterval;
          const targets = inside.slice().sort((a, b) => dist3(a.pos, f.pos) - dist3(b.pos, f.pos)).slice(0, POWERS.stormWell.chainMaxTargets);
          if (targets.length) {
            const pts = [v3(f.pos.x, f.pos.y, f.pos.z)];
            for (const o of targets) {
              pts.push(this.center(o));
              this.damage(o, POWERS.stormWell.chainDamage, f.owner, false, 'storm');
            }
            this.events.push({ t: 'chain', owner: f.owner, pts });
          }
        }
      }
      if (f.life > 0) keep.push(f);
    }
    this.fields = keep;
  }

  private center(o: Player): Vec3 { return v3(o.pos.x, o.pos.y + 1.0 - crouchDrop(o) * 0.5, o.pos.z); }

  /** Enemies of `team` whose centre is within radius and visible from pos (no damage through walls). */
  enemiesInRadius(pos: Vec3, radius: number, team: number): Player[] {
    const out: Player[] = [];
    for (const o of this.players) {
      if (!o.alive || o.team === team) continue;
      const c = this.center(o);
      if (dist3(c, pos) > radius) continue;
      if (!this.world.segmentClear(pos, c)) continue;
      out.push(o);
    }
    return out;
  }

  // ------------------------------------------------------------------ damage, death, spawn
  damage(target: Player, amount: number, attackerId: number, head: boolean, src: string) {
    if (!target.alive || amount <= 0) return;
    const attacker = attackerId >= 0 ? this.get(attackerId) : undefined;
    if (attacker && attacker.team === target.team && attacker !== target) { this.diag.friendlyDamageAttempts++; return; }
    if (target.spawnProtect > 0 && attacker) return;
    if (!this.mode.live && src !== 'fall') return;
    target.health -= amount;
    target.lastDamageTime = this.time;
    if (attacker) {
      target.lastAttacker = attacker.id;
      target.recentAttackers.set(attacker.id, this.time);
      attacker.stats.damage += amount;
      this.events.push({ t: 'hit', attacker: attacker.id, target: target.id, dmg: Math.round(amount), head, src });
    }
    if (target.health <= 0) this.kill(target, attacker, src);
  }

  private kill(victim: Player, attacker: Player | undefined, src: string) {
    victim.alive = false;
    victim.health = 0;
    victim.respawnTimer = PLAYER.respawnTime;
    victim.stats.deaths++;
    // environmental deaths credit the last enemy who damaged the victim recently
    let killer = attacker;
    if (!killer && victim.lastAttacker >= 0 && this.time - victim.lastDamageTime < 5) {
      const k = this.get(victim.lastAttacker);
      if (k && k.team !== victim.team) killer = k;
    }
    let assist = -1;
    for (const [aid, t] of victim.recentAttackers) {
      if (killer && aid === killer.id) continue;
      if (this.time - t > 5) continue;
      const a = this.get(aid);
      if (a && a.team !== victim.team) { a.stats.assists++; a.stats.score += 50; assist = aid; }
    }
    victim.recentAttackers.clear();
    if (killer) {
      killer.stats.kills++;
      killer.stats.score += 100;
      if (this.mode.onElimination(killer.team, victim.team)) this.events.push({ t: 'match', phase: 'ended' });
    }
    this.events.push({ t: 'kill', killer: killer ? killer.id : -1, victim: victim.id, src, assist });
    if (killer && killer.team !== victim.team && this.rules.id === 'arsenal' && this.mode.phase === 'live') this.arsenalAdvance(killer);
  }

  /** Arsenal Run: next gun on every kill; a kill at the final (knife) stage wins the match. */
  private arsenalAdvance(p: Player) {
    if (p.arsenal >= ARSENAL_LADDER.length - 1) {
      p.arsenal = ARSENAL_LADDER.length;
      this.mode.end(p.team, 'arsenal');
      this.events.push({ t: 'arsenal', id: p.id, level: p.arsenal });
      this.events.push({ t: 'match', phase: 'ended' });
      return;
    }
    p.arsenal++;
    this.events.push({ t: 'arsenal', id: p.id, level: p.arsenal });
    if (p.alive) { this.equip(p); this.events.push({ t: 'swap', id: p.id, slot: 0 }); }
  }

  spawn(p: Player) {
    const spawns = this.map.spawns.filter((s) => s.team === p.team);
    let best = spawns[0], bestScore = -Infinity;
    for (const s of spawns) {
      let minEnemy = 200, crowd = 0;
      for (const o of this.players) {
        if (!o.alive || o === p) continue;
        const d = dist3(o.pos, s.pos);
        if (o.team !== p.team) minEnemy = Math.min(minEnemy, d);
        else if (d < 2) crowd++;
      }
      const score = minEnemy - crowd * 30 + this.rng.next() * 4;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    p.pos.x = best.pos.x; p.pos.y = best.pos.y; p.pos.z = best.pos.z;
    p.vel.x = p.vel.y = p.vel.z = 0; p.ext.x = p.ext.z = 0;
    p.yaw = best.yaw; p.pitch = 0;
    p.input = { ...p.input, yaw: best.yaw, pitch: 0, fire: false };
    p.grounded = true;
    p.alive = true;
    p.health = PLAYER.maxHealth;
    p.spawnProtect = PLAYER.spawnProtection;
    p.lastDamageTime = -99;
    p.lastAttacker = -1;
    this.equip(p);
    p.powers.disruptedFor = 0; p.powers.cloakFor = 0;
    this.events.push({ t: 'spawn', id: p.id });
  }

  private useAmmoStation(p: Player) {
    const full = [0, 1].every((s) => p.weapons[s].reserve >= WEAPONS[weaponIn(p.loadout, s)].reserveAmmo);
    if (full) return;
    this.map.ammoStations.forEach((s, i) => {
      if (this.stationCd[i] > 0) return;
      if (Math.hypot(p.pos.x - s.x, p.pos.z - s.z) > AMMO_STATION.radius || Math.abs(p.pos.y - s.y) > 1.5) return;
      for (const slot of [0, 1]) {
        const W = WEAPONS[weaponIn(p.loadout, slot)], w = p.weapons[slot];
        w.reserve = Math.min(W.reserveAmmo, w.reserve + Math.ceil(W.reserveAmmo * AMMO_STATION.refillFrac));
      }
      this.stationCd[i] = AMMO_STATION.cooldown;
      this.events.push({ t: 'ammo', id: p.id });
    });
  }

  // ------------------------------------------------------------------ lag compensation
  private recordHistory() {
    const slot = this.tick % HISTORY;
    for (const p of this.players) {
      const h = this.history.get(p.id)!;
      h[slot * 4] = p.pos.x; h[slot * 4 + 1] = p.pos.y; h[slot * 4 + 2] = p.pos.z; h[slot * 4 + 3] = this.tick;
    }
  }

  private historyPos(id: number, tick: number, out: Vec3): Vec3 | null {
    const h = this.history.get(id);
    if (!h) return null;
    const slot = ((tick % HISTORY) + HISTORY) % HISTORY;
    if (h[slot * 4 + 3] !== tick) return null;
    out.x = h[slot * 4]; out.y = h[slot * 4 + 1]; out.z = h[slot * 4 + 2];
    return out;
  }

  teamPlayers(team: number): Player[] { return this.players.filter((p) => p.team === team); }
}

/**
 * Distance along a ray (origin o, unit dir d, length maxT) at which it first comes within
 * radius r of a player's vertical body segment, or -1.
 */
function segCapsuleT(o: Vec3, d: Vec3, maxT: number, feet: Vec3, r: number, top = 1.5): number {
  // treat the body as a vertical segment from y+0.3 to y+top (lower when crouched)
  const steps = Math.max(1, Math.ceil(maxT / 0.2));
  for (let i = 0; i <= steps; i++) {
    const t = (maxT * i) / steps;
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
    const cy = clamp(y, feet.y + 0.3, feet.y + top);
    const dx = x - feet.x, dy = y - cy, dz = z - feet.z;
    if (dx * dx + dy * dy + dz * dz <= r * r) return t;
  }
  return -1;
}

function newWeapon(): Player['weapon'] {
  return { ammo: 0, reserve: 0, reloadTimer: 0, fireTimer: 0, bloom: 0, latched: false, burstLeft: 0 };
}
