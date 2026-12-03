import { ARMORS, encodeCosmetic, RETICLES, SKINS } from '../shared/cosmetics';
import { DEFAULT_LOADOUT, PRIMARY_IDS, sanitizeLoadout, WEAPONS, WEAPON_IDS, type Loadout, type WeaponId } from '../shared/loadout';

/**
 * Player progression, stored in this browser (localStorage). Credits are earned by playing,
 * only spent in the in-game shop, and can never be bought with real money.
 *
 * Note: there are no accounts, so ownership lives on this device and the server cannot verify
 * it. The server still validates that every loadout is a legal combination.
 */
export type CosmeticKind = 'skin' | 'armor' | 'reticle';

export interface Profile {
  v: 1;
  xp: number;
  credits: number;
  weapons: WeaponId[];
  skins: string[]; armors: string[]; reticles: string[];
  /** Rift Pass tiers already granted. */
  claimed: number;
  equip: { skin: number; armor: number; reticle: number };
  loadout: Loadout;
  matches: number; wins: number;
}

export const XP_PER_TIER = 1000;
export const PASS_TIERS = 30;

export type Reward = { kind: 'credits'; amount: number } | { kind: CosmeticKind; id: string };

/** Rift Pass - Season 1. Free for everyone: tiers are earned with match XP only. */
export const PASS: Reward[] = Array.from({ length: PASS_TIERS }, (_, i): Reward => {
  const tier = i + 1;
  const special: Record<number, Reward> = {
    3: { kind: 'reticle', id: 'ring' }, 5: { kind: 'skin', id: 'carbon' }, 8: { kind: 'armor', id: 'graphite' },
    10: { kind: 'reticle', id: 'violet' }, 12: { kind: 'skin', id: 'jade' }, 15: { kind: 'armor', id: 'olive' },
    18: { kind: 'reticle', id: 'cyan' }, 20: { kind: 'armor', id: 'nebula' }, 23: { kind: 'skin', id: 'ember' },
    26: { kind: 'armor', id: 'crimson' }, 30: { kind: 'skin', id: 'rift' },
  };
  return special[tier] ?? { kind: 'credits', amount: tier % 5 === 0 ? 600 : 250 };
});

/** Pass-exclusive cosmetics (not sold in the shop). */
export const PASS_ONLY = new Set(['skin:rift', 'armor:nebula', 'reticle:violet']);

const KEY = 'rb_profile';
const fresh = (): Profile => ({
  v: 1, xp: 0, credits: 1000, weapons: WEAPON_IDS.filter((w) => WEAPONS[w].price === 0),
  skins: ['standard'], armors: ['standard'], reticles: ['dot'], claimed: 0,
  equip: { skin: 0, armor: 0, reticle: 0 }, loadout: { ...DEFAULT_LOADOUT }, matches: 0, wins: 0,
});

export class Progress {
  p: Profile;
  constructor() { this.p = load(); }

  save() { try { localStorage.setItem(KEY, JSON.stringify(this.p)); } catch { /* storage full / private mode */ } }

  get tier() { return Math.min(PASS_TIERS, Math.floor(this.p.xp / XP_PER_TIER)); }
  get tierProgress() { return this.tier >= PASS_TIERS ? 1 : (this.p.xp % XP_PER_TIER) / XP_PER_TIER; }

  owns(kind: 'weapon' | CosmeticKind, id: string): boolean {
    const list = kind === 'weapon' ? this.p.weapons : kind === 'skin' ? this.p.skins : kind === 'armor' ? this.p.armors : this.p.reticles;
    return (list as string[]).includes(id);
  }

  priceOf(kind: 'weapon' | CosmeticKind, id: string): number {
    if (kind === 'weapon') return WEAPONS[id as WeaponId]?.price ?? 0;
    const cat = kind === 'skin' ? SKINS : kind === 'armor' ? ARMORS : RETICLES;
    return cat.find((c) => c.id === id)?.price ?? 0;
  }

  /** Buy with credits. Returns an error message or null. */
  buy(kind: 'weapon' | CosmeticKind, id: string): string | null {
    if (this.owns(kind, id)) return 'Already owned';
    if (PASS_ONLY.has(`${kind}:${id}`)) return 'Rift Pass exclusive';
    const price = this.priceOf(kind, id);
    if (this.p.credits < price) return `Need ${price - this.p.credits} more credits`;
    this.p.credits -= price;
    this.grant(kind, id);
    this.save();
    return null;
  }

  private grant(kind: 'weapon' | CosmeticKind, id: string) {
    if (kind === 'weapon') this.p.weapons.push(id as WeaponId);
    else if (kind === 'skin') this.p.skins.push(id);
    else if (kind === 'armor') this.p.armors.push(id);
    else this.p.reticles.push(id);
  }

  equipCosmetic(kind: CosmeticKind, id: string) {
    if (!this.owns(kind, id)) return;
    const cat = kind === 'skin' ? SKINS : kind === 'armor' ? ARMORS : RETICLES;
    const i = cat.findIndex((c) => c.id === id);
    if (i >= 0) { this.p.equip[kind] = i; this.save(); }
  }

  get cosmeticCode() { return encodeCosmetic(this.p.equip.skin, this.p.equip.armor); }

  /** Saved loadout limited to owned weapons. */
  get loadout(): Loadout {
    const l = sanitizeLoadout(this.p.loadout);
    if (!this.p.weapons.includes(l.primary)) l.primary = 'vk7';
    if (!this.p.weapons.includes(l.secondary)) l.secondary = 'knife';
    return sanitizeLoadout(l);
  }
  setLoadout(l: Loadout) { this.p.loadout = sanitizeLoadout(l); this.save(); }

  /** Match rewards. XP goes to the Rift Pass; newly reached tiers are granted immediately. */
  award(r: { score: number; kills: number; assists: number; won: boolean; draw: boolean }) {
    const xp = Math.round(200 + r.score + (r.won ? 300 : r.draw ? 120 : 0));
    const credits = Math.round(60 + r.kills * 20 + r.assists * 10 + (r.won ? 150 : 0));
    const before = this.tier;
    this.p.xp += xp; this.p.credits += credits; this.p.matches++; if (r.won) this.p.wins++;
    const unlocked = this.claimEarned();
    this.save();
    return { xp, credits, tiersGained: this.tier - before, unlocked };
  }

  /** Grant every Rift Pass tier reached but not yet granted. */
  claimEarned(): Reward[] {
    const unlocked: Reward[] = [];
    while (this.p.claimed < this.tier) {
      const rw = PASS[this.p.claimed++];
      if (rw.kind === 'credits') this.p.credits += rw.amount;
      else if (this.owns(rw.kind, rw.id)) this.p.credits += 300; // duplicate: refunded as credits
      else this.grant(rw.kind, rw.id);
      unlocked.push(rw);
    }
    if (unlocked.length) this.save();
    return unlocked;
  }
}

export function rewardLabel(r: Reward): string {
  if (r.kind === 'credits') return `${r.amount} CR`;
  const cat = r.kind === 'skin' ? SKINS : r.kind === 'armor' ? ARMORS : RETICLES;
  return `${cat.find((c) => c.id === r.id)?.name ?? r.id} ${r.kind === 'skin' ? 'weapon skin' : r.kind === 'armor' ? 'armour' : 'reticle'}`;
}

function load(): Profile {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Profile> | null;
    if (!raw || raw.v !== 1) return fresh();
    const f = fresh();
    const p: Profile = { ...f, ...raw, equip: { ...f.equip, ...raw.equip }, loadout: { ...f.loadout, ...raw.loadout } };
    // never trust stored values blindly: keep only known ids
    p.weapons = [...new Set([...f.weapons, ...(p.weapons ?? []).filter((w) => WEAPON_IDS.includes(w))])];
    p.skins = [...new Set(['standard', ...(p.skins ?? []).filter((s) => SKINS.some((c) => c.id === s))])];
    p.armors = [...new Set(['standard', ...(p.armors ?? []).filter((s) => ARMORS.some((c) => c.id === s))])];
    p.reticles = [...new Set(['dot', ...(p.reticles ?? []).filter((s) => RETICLES.some((c) => c.id === s))])];
    p.xp = Math.max(0, Number(p.xp) || 0); p.credits = Math.max(0, Number(p.credits) || 0);
    p.claimed = Math.max(0, Math.min(PASS_TIERS, Number(p.claimed) || 0));
    if (!(PRIMARY_IDS as WeaponId[]).includes(p.loadout.primary)) p.loadout = { ...DEFAULT_LOADOUT };
    return p;
  } catch { return fresh(); }
}
