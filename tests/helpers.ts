import { POWERS, PLAYER } from '../src/shared/config';
import { magSize, WEAPONS } from '../src/shared/loadout';
import { createHeadlessMatch, type SlotSpec } from '../src/shared/match/headless';
import { PERSONALITIES } from '../src/shared/ai/profiles';
import type { Difficulty } from '../src/shared/sim/types';

export interface Violations {
  firedWithEmptyMag: number;
  ammoOverMag: number;
  castOnCooldown: number;
  friendlyHits: number;
  embedded: number;
  swaps: number;
  killsBySrc: Record<string, number>;
  outOfBounds: number;
  fellThrough: number;
}

/** Bot-vs-bot match that checks fairness invariants every tick. */
export function runBotMatch(o: { size: number; dA?: Difficulty; dB?: Difficulty; seconds: number; seed: number; slots?: SlotSpec[] }) {
  const slots: SlotSpec[] = o.slots ?? [];
  if (!o.slots) {
    for (let i = 0; i < o.size; i++) slots.push({ team: 0, kind: 'bot', difficulty: o.dA ?? 'normal', personality: PERSONALITIES[i % 4] });
    for (let i = 0; i < o.size; i++) slots.push({ team: 1, kind: 'bot', difficulty: o.dB ?? o.dA ?? 'normal', personality: PERSONALITIES[(i + 2) % 4] });
  }
  const { game, bots } = createHeadlessMatch({ slots, seed: o.seed, cfg: { teamSize: o.size, timeLimit: o.seconds, scoreLimit: 999 } });
  const v: Violations = { firedWithEmptyMag: 0, ammoOverMag: 0, castOnCooldown: 0, friendlyHits: 0, embedded: 0, outOfBounds: 0, fellThrough: 0, swaps: 0, killsBySrc: {} };
  const lastCast = new Map<string, number>();
  const prevAmmo = new Map<number, number>();
  const b = game.map.bounds;
  let ticks = 0;
  while (game.mode.phase !== 'ended') {
    for (const p of game.players) prevAmmo.set(p.id, p.weapon.ammo);
    bots.update();
    game.step();
    ticks++;
    for (const e of game.events) {
      if (e.t === 'swap') v.swaps++;
      if (e.t === 'kill') v.killsBySrc[e.src] = (v.killsBySrc[e.src] ?? 0) + 1;
      if (e.t === 'shot' && (prevAmmo.get(e.id) ?? 0) <= 0 && !game.activeWeapon(game.get(e.id)!).melee) v.firedWithEmptyMag++;
      if (e.t === 'hit') { const a = game.get(e.attacker), t = game.get(e.target); if (a && t && a.team === t.team && a.id !== t.id) v.friendlyHits++; }
      if (e.t === 'cast') {
        // a fused cast (storm) consumes both cooldowns, so track per power slot
        const keys = e.kind === 'storm' ? ['volt', 'gravity'] : [e.kind];
        for (const k of keys) {
          const key = `${e.id}:${k}`, prev = lastCast.get(key);
          const cd = k === 'volt' ? POWERS.volt.cooldown : POWERS.gravity.cooldown;
          if (prev !== undefined && game.time - prev < Math.min(cd, POWERS.stormWell.cooldown) - 0.05) v.castOnCooldown++;
          lastCast.set(key, game.time);
        }
      }
    }
    for (const p of game.players) {
      if (p.weapon.ammo > magSize(p.loadout, p.slot) || p.weapon.reserve > WEAPONS[p.slot ? p.loadout.secondary : p.loadout.primary].reserveAmmo) v.ammoOverMag++;
      if (!p.alive) continue;
      if (cylinderInBox(game.map.solids, p.pos.x, p.pos.y, p.pos.z)) v.embedded++;
      if (p.pos.x < b.minX || p.pos.x > b.maxX || p.pos.z < b.minZ || p.pos.z > b.maxZ) v.outOfBounds++;
      if (p.pos.y < -4.6) v.fellThrough++;
    }
  }
  return { game, bots, v, ticks };
}

/**
 * True if the player's collision cylinder penetrates a solid box by more than 10 cm
 * (sub-10cm grazes happen legitimately at step-height ledges and from float rounding).
 */
export function cylinderInBox(solids: { min: [number, number, number]; max: [number, number, number] }[], x: number, y: number, z: number): boolean {
  const TOL = 0.1;
  const r = PLAYER.radius - TOL, y0 = y + PLAYER.stepHeight + TOL, y1 = y + PLAYER.height - TOL;
  for (const s of solids) {
    if (s.max[1] <= y0 || s.min[1] >= y1) continue;
    const cx = Math.min(s.max[0], Math.max(s.min[0], x)), cz = Math.min(s.max[2], Math.max(s.min[2], z));
    if ((x - cx) ** 2 + (z - cz) ** 2 < r * r) return true;
  }
  return false;
}
