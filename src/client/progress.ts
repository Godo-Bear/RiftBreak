import { ARMORS, decodeLook, DEFAULT_LOOK, encodeCosmetic, encodeLook, RETICLES, SKINS, type Look } from '../shared/cosmetics';
import { DEFAULT_LOADOUT, PRIMARY_IDS, sanitizeLoadout, type Loadout, type WeaponId } from '../shared/loadout';
import { MISSIONS, STORY_DIFFICULTY, STORY_START, type MissionDef, type StoryDifficulty, type UnlockId } from '../shared/story/campaign';

/**
 * Player progression, stored in this browser (localStorage). Credits are earned by playing,
 * only spent on cosmetics in the in-game shop, and can never be bought with real money.
 *
 * Weapons, powers and gear: every item is available in multiplayer and practice. In the story
 * campaign they unlock mission by mission (see shared/story/campaign).
 *
 * Note: there are no accounts, so ownership lives on this device and the server cannot verify
 * it. The server still validates that every loadout is a legal combination.
 */
export type CosmeticKind = 'skin' | 'armor' | 'reticle';

export interface Profile {
  v: 1;
  xp: number;
  credits: number;
  /** @deprecated kept from the shop-bought-guns era; every weapon is available outside the campaign. */
  weapons?: WeaponId[];
  skins: string[]; armors: string[]; reticles: string[];
  /** Rift Pass tiers already granted. */
  claimed: number;
  equip: { skin: number; armor: number; reticle: number };
  /** Operator appearance (encoded Look; every option is free). */
  look: number;
  loadout: Loadout;
  matches: number; wins: number;
  /** Campaign: best stars per cleared mission id. */
  story: Record<string, number>;
  /** Campaign loadout (limited to story unlocks). */
  storyLoadout: Loadout;
  storyDiff: StoryDifficulty;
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
  v: 1, xp: 0, credits: 1000,
  skins: ['standard'], armors: ['standard'], reticles: ['dot'], claimed: 0,
  equip: { skin: 0, armor: 0, reticle: 0 }, look: encodeLook(DEFAULT_LOOK), loadout: { ...DEFAULT_LOADOUT }, matches: 0, wins: 0,
  story: {}, storyLoadout: { ...DEFAULT_LOADOUT }, storyDiff: 'operative',
});

/** Campaign-exclusive cosmetics (earned in the story, not sold). */
export const STORY_ONLY = new Set(['skin:relic', 'armor:warden']);

export class Progress {
  p: Profile;
  /** Called after every save (the account layer uploads progress from here). */
  onSave: ((p: Profile) => void) | null = null;
  constructor() { this.p = load(); }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.p)); } catch { /* storage full / private mode */ }
    this.onSave?.(this.p);
  }

  /** Swap in another profile (an account's progress) without triggering an upload. */
  replace(raw: unknown) {
    this.p = normalizeProfile(raw);
    try { localStorage.setItem(KEY, JSON.stringify(this.p)); } catch { /* ignore */ }
  }

  /** True when nothing has been earned yet (a brand-new guest). */
  get isFresh() { return this.p.xp === 0 && this.p.matches === 0 && Object.keys(this.p.story).length === 0; }

  get tier() { return Math.min(PASS_TIERS, Math.floor(this.p.xp / XP_PER_TIER)); }
  get tierProgress() { return this.tier >= PASS_TIERS ? 1 : (this.p.xp % XP_PER_TIER) / XP_PER_TIER; }

  owns(kind: CosmeticKind, id: string): boolean {
    const list = kind === 'skin' ? this.p.skins : kind === 'armor' ? this.p.armors : this.p.reticles;
    return list.includes(id);
  }

  priceOf(kind: CosmeticKind, id: string): number {
    const cat = kind === 'skin' ? SKINS : kind === 'armor' ? ARMORS : RETICLES;
    return cat.find((c) => c.id === id)?.price ?? 0;
  }

  /** Buy with credits. Returns an error message or null. */
  buy(kind: CosmeticKind, id: string): string | null {
    if (this.owns(kind, id)) return 'Already owned';
    if (PASS_ONLY.has(`${kind}:${id}`)) return 'Rift Pass exclusive';
    if (STORY_ONLY.has(`${kind}:${id}`)) return 'Earned in the story campaign';
    const price = this.priceOf(kind, id);
    if (this.p.credits < price) return `Need ${price - this.p.credits} more credits`;
    this.p.credits -= price;
    this.grant(kind, id);
    this.save();
    return null;
  }

  private grant(kind: CosmeticKind, id: string) {
    if (kind === 'skin') this.p.skins.push(id);
    else if (kind === 'armor') this.p.armors.push(id);
    else this.p.reticles.push(id);
  }

  equipCosmetic(kind: CosmeticKind, id: string) {
    if (!this.owns(kind, id)) return;
    const cat = kind === 'skin' ? SKINS : kind === 'armor' ? ARMORS : RETICLES;
    const i = cat.findIndex((c) => c.id === id);
    if (i >= 0) { this.p.equip[kind] = i; this.save(); }
  }

  get cosmeticCode() { return encodeCosmetic(this.p.equip.skin, this.p.equip.armor, this.p.look); }
  get look(): Look { return decodeLook(this.p.look); }
  setLook(l: Look) { this.p.look = encodeLook(l); this.save(); }

  /** Multiplayer / practice loadout: every weapon, power and gear is available. */
  get loadout(): Loadout { return sanitizeLoadout(this.p.loadout); }
  setLoadout(l: Loadout) { this.p.loadout = sanitizeLoadout(l); this.save(); }

  // ------------------------------------------------------------------ story campaign
  cleared(id: string) { return (this.p.story[id] ?? 0) > 0; }
  /** A mission is playable once the one before it is cleared. */
  missionOpen(m: MissionDef) { const i = MISSIONS.indexOf(m); return i <= 0 || this.cleared(MISSIONS[i - 1].id); }
  get storyStars() { return Object.values(this.p.story).reduce((a, b) => a + b, 0); }
  /** Campaign items unlocked so far: the starting kit plus every cleared mission's unlocks. */
  get storyUnlocks(): Set<UnlockId> {
    const s = new Set<UnlockId>(STORY_START);
    for (const m of MISSIONS) if (this.cleared(m.id)) m.unlocks.forEach((u) => s.add(u));
    return s;
  }
  /** Campaign loadout: saved choice limited to unlocks, then the mission's forced parts on top. */
  storyLoadoutFor(m?: MissionDef): Loadout {
    const u = this.storyUnlocks, l = sanitizeLoadout(this.p.storyLoadout);
    if (!u.has(l.primary)) l.primary = 'vk7';
    if (!u.has(l.secondary) || l.secondary === l.primary) l.secondary = 'knife';
    if (!u.has(l.q)) l.q = 'volt';
    if (!u.has(l.e)) l.e = 'gravity';
    if (!u.has(l.gear)) l.gear = 'mags';
    return sanitizeLoadout({ ...l, ...m?.forced });
  }
  setStoryLoadout(l: Loadout) { this.p.storyLoadout = sanitizeLoadout(l); this.save(); }
  setStoryDiff(d: StoryDifficulty) { if (d in STORY_DIFFICULTY) { this.p.storyDiff = d; this.save(); } }

  /** Record a mission result. First clears pay in full and grant the unlocks; replays pay 25%. */
  completeMission(m: MissionDef, won: boolean, stars: number) {
    const first = won && !this.cleared(m.id);
    const k = won ? (first ? 1 : 0.25) : 0.1;
    const xp = Math.round(m.xp * k), credits = Math.round(m.credits * k);
    const before = this.tier;
    const newUnlocks: UnlockId[] = first ? [...m.unlocks] : [];
    if (won) this.p.story[m.id] = Math.max(this.p.story[m.id] ?? 0, stars);
    for (const u of newUnlocks) {
      if (u === 'skin:relic' && !this.owns('skin', 'relic')) this.grant('skin', 'relic');
      if (u === 'armor:warden' && !this.owns('armor', 'warden')) this.grant('armor', 'warden');
    }
    this.p.xp += xp; this.p.credits += credits;
    const passRewards = this.claimEarned();
    this.save();
    return { xp, credits, first, newUnlocks, tiersGained: this.tier - before, passRewards };
  }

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
  try { return normalizeProfile(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return fresh(); }
}

/** Validate a stored or downloaded profile, keeping only known ids. */
export function normalizeProfile(input: unknown): Profile {
  try {
    const raw = input as Partial<Profile> | null;
    if (!raw || raw.v !== 1) return fresh();
    const f = fresh();
    const p: Profile = { ...f, ...raw, equip: { ...f.equip, ...raw.equip }, loadout: { ...f.loadout, ...raw.loadout } };
    // never trust stored values blindly: keep only known ids
    delete p.weapons;
    p.story = Object.fromEntries(Object.entries(p.story && typeof p.story === 'object' ? p.story : {})
      .filter(([id, v]) => MISSIONS.some((m) => m.id === id) && typeof v === 'number').map(([id, v]) => [id, Math.max(0, Math.min(3, Math.floor(v)))]));
    p.storyLoadout = sanitizeLoadout({ ...f.storyLoadout, ...raw.storyLoadout });
    if (!(p.storyDiff in STORY_DIFFICULTY)) p.storyDiff = 'operative';
    p.look = encodeLook(decodeLook(p.look));
    p.skins = [...new Set(['standard', ...(p.skins ?? []).filter((s) => SKINS.some((c) => c.id === s))])];
    p.armors = [...new Set(['standard', ...(p.armors ?? []).filter((s) => ARMORS.some((c) => c.id === s))])];
    p.reticles = [...new Set(['dot', ...(p.reticles ?? []).filter((s) => RETICLES.some((c) => c.id === s))])];
    p.xp = Math.max(0, Number(p.xp) || 0); p.credits = Math.max(0, Number(p.credits) || 0);
    p.claimed = Math.max(0, Math.min(PASS_TIERS, Number(p.claimed) || 0));
    if (!(PRIMARY_IDS as WeaponId[]).includes(p.loadout.primary)) p.loadout = { ...DEFAULT_LOADOUT };
    return p;
  } catch { return fresh(); }
}
