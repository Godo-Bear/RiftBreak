// Quick headless run of every game mode with bots (dev tool: npx tsx tools/modes-check.ts)
import { createHeadlessMatch } from '../src/shared/match/headless';
import { MODE_IDS } from '../src/shared/modes';

for (const mode of (process.argv[2] ? [process.argv[2]] : MODE_IDS) as typeof MODE_IDS) {
  const slots = [0, 1, 0, 1, 0, 1, 0, 1].map((team) => ({ team, kind: 'bot' as const }));
  const { game, bots } = createHeadlessMatch({ slots, seed: 7, cfg: { teamSize: 4, mode, timeLimit: 300 } });
  let maxY = 0, levels = 0, casts = 0, knife = 0;
  for (let i = 0; i < 300 * 30 + 200 && game.mode.phase !== 'ended'; i++) {
    bots.update(); game.step();
    for (const p of game.players) if (p.alive && p.grounded === false) maxY = Math.max(maxY, p.vel.y);
    for (const e of game.events) { if (e.t === 'arsenal') levels++; if (e.t === 'cast') casts++; if (e.t === 'kill' && e.src === 'knife') knife++; }
  }
  const top = Math.max(...game.players.map((p) => p.arsenal));
  console.log(`${mode.padEnd(10)} phase=${game.mode.phase} reason=${game.mode.endReason} t=${game.time.toFixed(0)}s scores=${game.mode.scores} winner=${game.mode.winner} casts=${casts}` +
    (mode === 'arsenal' ? ` promotions=${levels} topStage=${top} knifeKills=${knife}` : ''));
}
