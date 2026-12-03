// Headless run of every campaign mission with a bot standing in for the player
// (dev tool: npx tsx tools/story-check.ts [missionId|''] [stand-in difficulty] [enemy shift]).
// Shows whether each objective is reachable and roughly how long it takes.
import { BotManager } from '../src/shared/ai/botManager';
import { NEXUS_09 } from '../src/shared/map/nexus09';
import { Game } from '../src/shared/sim/game';
import { MISSIONS } from '../src/shared/story/campaign';
import { missionConfig, MissionRunner, populateMission } from '../src/shared/story/mission';
import type { Difficulty } from '../src/shared/sim/types';

const only = process.argv[2];
const diff = (process.argv[3] ?? 'hard') as Difficulty;
const shift = Number(process.argv[4] ?? 0);
let wins = 0;
for (const m of MISSIONS.filter((x) => !only || x.id === only)) {
  const game = new Game(NEXUS_09, missionConfig(m), 11);
  const bots = new BotManager(game, 5);
  const you = populateMission(game, bots, m, { name: 'You', controller: 'bot', difficulty: diff, loadout: { primary: 'vk7', secondary: m.forced?.secondary ?? 'p4', q: 'volt', e: 'gravity', gear: 'mags', ...m.forced } }, shift);
  // the stand-in keeps the mission's forced kit even though it is a bot slot
  if (m.forced) bots.loadoutOverrides.set(you, m.forced);
  const run = new MissionRunner(game, m, you);
  for (let i = 0; i < (m.timeLimit + 60) * 30 && !run.progress.done; i++) { bots.update(); game.step(); run.step(1 / 30); }
  const p = run.progress;
  if (p.won) wins++;
  console.log(`${m.id.padEnd(4)} ${m.title.padEnd(16)} ${p.won ? 'WON ' : 'LOST'} stars=${p.stars} ${p.value.toFixed(0)}/${p.goal} t=${p.elapsed.toFixed(0)}s deaths=${p.deaths}${p.failReason ? ' (' + p.failReason + ')' : ''}`);
}
console.log(`${wins} missions won by the bot stand-in`);
