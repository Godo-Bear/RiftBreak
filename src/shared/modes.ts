import type { WeaponId } from './loadout';

/** Playable rule sets. Every mode is two teams on NEXUS-09; bots play all of them. */
export type ModeId = 'clash' | 'arsenal' | 'lowgrav' | 'overcharge';

export interface ModeDef {
  id: ModeId;
  name: string;
  desc: string;
  /** Multiplies world gravity for every player (prediction uses the same value). */
  gravityMul: number;
  /** Multiplies every ability cooldown. */
  cooldownMul: number;
  /** Eliminations needed to win, per team size step (Arsenal Run ends on a final-stage knife kill instead). */
  scoreBase: number;
}

export const MODES: Record<ModeId, ModeDef> = {
  clash: { id: 'clash', name: 'TEAM CLASH', desc: 'Two teams, first to the elimination target wins.', gravityMul: 1, cooldownMul: 1, scoreBase: 20 },
  arsenal: {
    id: 'arsenal', name: 'ARSENAL RUN',
    desc: 'Every kill swaps your gun for the next one in the ladder. First to land a knife kill at the end of the ladder wins for their team.',
    gravityMul: 1, cooldownMul: 1, scoreBase: 999,
  },
  lowgrav: { id: 'lowgrav', name: 'LOW-G CLASH', desc: 'Team Clash with 35% gravity: huge jumps, long falls, aerial fights.', gravityMul: 0.35, cooldownMul: 1, scoreBase: 20 },
  overcharge: { id: 'overcharge', name: 'OVERCHARGE', desc: 'Team Clash with ability cooldowns cut to 35%. Powers everywhere.', gravityMul: 1, cooldownMul: 0.35, scoreBase: 25 },
};

export const MODE_IDS: ModeId[] = ['clash', 'arsenal', 'lowgrav', 'overcharge'];
export const isModeId = (v: unknown): v is ModeId => typeof v === 'string' && (MODE_IDS as string[]).includes(v);

/** Arsenal Run weapon ladder: a kill with stage N moves you to stage N+1. The knife is the final stage. */
export const ARSENAL_LADDER: WeaponId[] = ['vk7', 'rk9', 'bx3', 'hx2', 'bv12', 'ls3', 'p4', 'knife'];
