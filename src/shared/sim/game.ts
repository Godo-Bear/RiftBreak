import { AMMO_STATION, PLAYER, POWERS, RIFLE, TICK_DT } from '../config';
import type { MapDef } from '../map/types';
import { clamp, dist3, norm3, raySphere, rayCylinderY, v3, viewDir, type Vec3 } from '../math';
import { NavGrid } from '../nav/navgrid';
import { Rng } from '../rng';
import { World } from '../world/world';
import { stepMovement } from './movement';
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
      pos: v3(), vel: v3(), ext: v3(), yaw: 0, pitch: 0,
      grounded: true, sprinting: false, aiming: false,
      health: PLAYER.maxHealth, alive: false, respawnTimer: 0, spawnProtect: 0,
      lastDamageTime: -99, lastAttacker: -1, recentAttackers: new Map(),
      weapon: { ammo: RIFLE.magSize, reserve: RIFLE.reserveAmmo, reloadTimer: 0, fireTimer: 0, bloom: 0 },
      powers: { voltCd: 0, gravityCd: 0, disruptedFor: 0 },
      stats: { kills: 0, deaths: 0, assists: 0, damage: 0, shots: 0, hits: 0, voltUsed: 0, gravityUsed: 0, stormUsed: 0, score: 0 },
      input: emptyInput(), prevInput: emptyInput(), lastProcessedSeq: 0,
    };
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

    const change = this.mode.update(dt);
    if (change) this.events.push({ t: 'match', phase: change });
    const live = this.mode.phase === 'live';
    const frozen = this.mode.phase === 'warmup';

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

      stepMovement(p, inp, dt, this.world, true, p.ext);
      const decay = Math.exp(-5 * dt);
      p.ext.x *= decay; p.ext.z *= decay;
      if (p.sprinting && p.grounded && this.tick % 8 === 0) {
        this.events.push({ t: 'sound', kind: 'footstep', pos: v3(p.pos.x, p.pos.y, p.pos.z), src: p.id, team: p.team });
      }
      if (p.spawnProtect > 0) p.spawnProtect -= dt;

      this.updateWeapon(p, inp, dt, live);
      this.updatePowers(p, inp, dt, live);

      // regeneration
      if (this.time - p.lastDamageTime > PLAYER.regenDelay && p.health < PLAYER.maxHealth) {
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
    const w = p.weapon;
    if (w.fireTimer > 0) w.fireTimer -= dt;
    w.bloom = Math.max(0, w.bloom - RIFLE.spreadRecovery * dt);
    if (w.reloadTimer > 0) {
      w.reloadTimer -= dt;
      if (w.reloadTimer <= 0) {
        const take = Math.min(RIFLE.magSize - w.ammo, w.reserve);
        w.ammo += take; w.reserve -= take; w.reloadTimer = 0;
      }
      return;
    }
    const wantsReload = (inp.reload && !p.prevInput.reload) || (inp.fire && w.ammo === 0);
    if (wantsReload && w.ammo < RIFLE.magSize && w.reserve > 0) {
      w.reloadTimer = RIFLE.reloadTime;
      this.events.push({ t: 'reload', id: p.id });
      return;
    }
    if (!inp.fire || p.sprinting || w.ammo <= 0 || w.fireTimer > 0) return;
    // fire
    w.fireTimer += RIFLE.fireInterval;
    if (w.fireTimer < 0) w.fireTimer = 0;
    w.ammo--;
    p.stats.shots++;
    p.spawnProtect = 0;
    const speed = Math.hypot(p.vel.x, p.vel.z);
    let spread = (inp.aim ? RIFLE.spreadAim : RIFLE.spreadHip) + w.bloom;
    if (speed > 1) spread += RIFLE.spreadMove * Math.min(1, speed / PLAYER.walkSpeed) * (inp.aim ? 0.5 : 1);
    if (!p.grounded) spread += RIFLE.spreadAir;
    w.bloom = Math.min(RIFLE.spreadMax, w.bloom + RIFLE.spreadPerShot);
    const dir = viewDir(v3(), p.yaw, p.pitch);
    this.applySpread(dir, spread * (Math.PI / 180));
    const eye = v3(p.pos.x, p.pos.y + PLAYER.eyeHeight, p.pos.z);
    this.hitscan(p, eye, dir, inp.viewTick, live);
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
  private hitscan(p: Player, eye: Vec3, dir: Vec3, viewTick: number | undefined, live: boolean) {
    const wallDist = this.world.raycast(eye, dir, RIFLE.range);
    let best = wallDist, target: Player | null = null, head = false;
    const rewind = p.controller === 'human' && viewTick !== undefined
      ? clamp(this.tick - viewTick, 0, MAX_REWIND) : 0;
    const tmp = v3();
    for (const o of this.players) {
      if (o === p || !o.alive || o.team === p.team) continue;
      const op = rewind > 0 ? this.historyPos(o.id, this.tick - rewind, tmp) ?? o.pos : o.pos;
      const th = raySphere(eye, dir, op.x, op.y + PLAYER.headY, op.z, PLAYER.headRadius, best);
      if (th >= 0 && th < best) { best = th; target = o; head = true; }
      const tb = rayCylinderY(eye, dir, op.x, op.z, op.y, op.y + PLAYER.bodyTop, PLAYER.bodyRadius, best);
      if (tb >= 0 && tb < best) { best = tb; target = o; head = false; }
    }
    const end = v3(eye.x + dir.x * best, eye.y + dir.y * best, eye.z + dir.z * best);
    this.events.push({ t: 'shot', id: p.id, from: eye, to: end, hit: target ? target.id : -1 });
    this.events.push({ t: 'sound', kind: 'gunshot', pos: eye, src: p.id, team: p.team });
    if (target && live) {
      // defensive: the hit must be in front of the first wall
      if (best > wallDist + 1e-3) { this.diag.shotsThroughWalls++; return; }
      let dmg = RIFLE.damage;
      if (best > RIFLE.falloffStart) {
        const t = clamp((best - RIFLE.falloffStart) / (RIFLE.falloffEnd - RIFLE.falloffStart), 0, 1);
        dmg *= 1 - (1 - RIFLE.falloffMin) * t;
      }
      if (head) dmg *= RIFLE.headMultiplier;
      p.stats.hits++;
      this.damage(target, dmg, p.id, head, 'rifle');
    }
  }

  // ------------------------------------------------------------------ powers
  private updatePowers(p: Player, inp: InputCmd, dt: number, live: boolean) {
    const pw = p.powers;
    if (pw.voltCd > 0) pw.voltCd = Math.max(0, pw.voltCd - dt);
    if (pw.gravityCd > 0) pw.gravityCd = Math.max(0, pw.gravityCd - dt);
    if (pw.disruptedFor > 0) pw.disruptedFor = Math.max(0, pw.disruptedFor - dt);
    if (!live || pw.disruptedFor > 0) return;
    const voltPress = inp.volt && !p.prevInput.volt;
    const gravPress = inp.gravity && !p.prevInput.gravity;
    const fusePress = (inp.fuse && !p.prevInput.fuse) || (voltPress && gravPress);
    if (fusePress) {
      if (pw.voltCd <= 0 && pw.gravityCd <= 0) {
        this.cast(p, 'storm');
        pw.voltCd = POWERS.stormWell.cooldown; pw.gravityCd = POWERS.stormWell.cooldown;
        p.stats.stormUsed++;
      }
      return;
    }
    if (voltPress && pw.voltCd <= 0) { this.cast(p, 'volt'); pw.voltCd = POWERS.volt.cooldown; p.stats.voltUsed++; }
    if (gravPress && pw.gravityCd <= 0) { this.cast(p, 'gravity'); pw.gravityCd = POWERS.gravity.cooldown; p.stats.gravityUsed++; }
  }

  private cast(p: Player, kind: ProjectileKind) {
    const def = kind === 'volt' ? POWERS.volt : kind === 'gravity' ? POWERS.gravity : POWERS.stormWell;
    const dir = viewDir(v3(), p.yaw, p.pitch);
    const eye = v3(p.pos.x, p.pos.y + PLAYER.eyeHeight - 0.15, p.pos.z);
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
      const radius = pr.kind === 'volt' ? POWERS.volt.radius : pr.kind === 'gravity' ? POWERS.gravity.radius : POWERS.stormWell.radius;
      const wall = this.world.raycast(pr.pos, dir, stepLen);
      // direct hit on an enemy (closest approach along the segment)
      let hitP: Player | null = null, hitT = wall;
      for (const o of this.players) {
        if (!o.alive || o.team === pr.team) continue;
        const t = segCapsuleT(pr.pos, dir, hitT, o.pos, PLAYER.bodyRadius + radius);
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

  private updateFields(dt: number) {
    const keep: Field[] = [];
    for (const f of this.fields) {
      f.life -= dt;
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

  private center(o: Player): Vec3 { return v3(o.pos.x, o.pos.y + 1.0, o.pos.z); }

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
    p.weapon.ammo = RIFLE.magSize; p.weapon.reserve = RIFLE.reserveAmmo; p.weapon.reloadTimer = 0; p.weapon.bloom = 0;
    p.powers.disruptedFor = 0;
    this.events.push({ t: 'spawn', id: p.id });
  }

  private useAmmoStation(p: Player) {
    if (p.weapon.reserve >= RIFLE.reserveAmmo) return;
    this.map.ammoStations.forEach((s, i) => {
      if (this.stationCd[i] > 0) return;
      if (Math.hypot(p.pos.x - s.x, p.pos.z - s.z) > AMMO_STATION.radius || Math.abs(p.pos.y - s.y) > 1.5) return;
      p.weapon.reserve = Math.min(RIFLE.reserveAmmo, p.weapon.reserve + AMMO_STATION.refill);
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
function segCapsuleT(o: Vec3, d: Vec3, maxT: number, feet: Vec3, r: number): number {
  // sample-free solution: treat the body as a vertical segment from y+0.3 to y+1.5
  const steps = Math.max(1, Math.ceil(maxT / 0.2));
  for (let i = 0; i <= steps; i++) {
    const t = (maxT * i) / steps;
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
    const cy = clamp(y, feet.y + 0.3, feet.y + 1.5);
    const dx = x - feet.x, dy = y - cy, dz = z - feet.z;
    if (dx * dx + dy * dy + dz * dz <= r * r) return t;
  }
  return -1;
}
