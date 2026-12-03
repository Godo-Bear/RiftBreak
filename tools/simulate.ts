// Run headless bot matches and print behaviour / performance statistics.
// Usage: npx tsx tools/simulate.ts [teamSize] [difficultyA] [difficultyB] [seconds] [seed]
import { createHeadlessMatch } from '../src/shared/match/headless';
import { PERSONALITIES } from '../src/shared/ai/profiles';
import type { Difficulty } from '../src/shared/sim/types';

const size = Number(process.argv[2] ?? 2);
const dA = (process.argv[3] ?? 'normal') as Difficulty;
const dB = (process.argv[4] ?? dA) as Difficulty;
const seconds = Number(process.argv[5] ?? 240);
const seed = Number(process.argv[6] ?? 1);

const slots = [];
for (let i = 0; i < size; i++) slots.push({ team: 0, kind: 'bot' as const, difficulty: dA, personality: PERSONALITIES[i % 4] });
for (let i = 0; i < size; i++) slots.push({ team: 1, kind: 'bot' as const, difficulty: dB, personality: PERSONALITIES[(i + 2) % 4] });
const { game, bots } = createHeadlessMatch({ slots, seed, cfg: { teamSize: size, timeLimit: seconds, scoreLimit: 999 } });

const t0 = performance.now();
let simMs = 0;
while (game.mode.phase !== 'ended') {
  bots.update();
  const s = performance.now();
  game.step();
  simMs += performance.now() - s;
}
const wall = performance.now() - t0;
console.log(`${size}v${size} ${dA} vs ${dB}, ${seconds}s simulated in ${wall.toFixed(0)}ms (AI ${bots.aiMs.toFixed(0)}ms = ${(bots.aiMs / game.tick).toFixed(3)}ms/tick, sim ${(simMs / game.tick).toFixed(3)}ms/tick)`);
console.log('score', game.mode.scores, 'winner', game.mode.winner, 'diag', game.diag);
for (const p of game.players) {
  const b = bots.brains.get(p.id)!;
  const acc = p.stats.shots ? ((p.stats.hits / p.stats.shots) * 100).toFixed(1) : '-';
  const react = b.stats.reactionSamples.length ? (b.stats.reactionSamples.reduce((a, c) => a + c, 0) / b.stats.reactionSamples.length).toFixed(2) : '-';
  const gt = Object.entries(b.stats.goalTime).filter(([, v]) => v > 1).map(([k, v]) => `${k}:${v.toFixed(0)}`).join(' ');
  console.log(`T${p.team} ${p.name.padEnd(9)} ${p.personality.padEnd(8)} ${p.difficulty.padEnd(6)} ${p.loadout.primary}+${p.loadout.secondary}/${p.loadout.q}/${p.loadout.e} K${p.stats.kills} D${p.stats.deaths} A${p.stats.assists} acc ${acc}% react ${react}s ` +
    `V${p.stats.voltUsed} G${p.stats.gravityUsed} S${p.stats.stormUsed} D${p.stats.dashUsed} M${p.stats.mendUsed} Mi${p.stats.mineUsed} Sh${p.stats.shroudUsed} rel ${b.stats.reloads} noLos ${b.stats.shotsWithoutLos} ` +
    `stuck ${b.nav.stats.stuckEvents}/${b.nav.stats.longestStuck.toFixed(1)}s fail ${b.nav.stats.failures} flank ${b.stats.flankAttempts} cover ${b.stats.coverReached} retreat ${b.stats.retreats}\n    ${gt}`);
}
