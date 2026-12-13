// Headless run of every campaign mission with a bot standing in for the player
// (dev tool: npx tsx tools/story-check.ts [missionId|''] [stand-in difficulty] [enemy shift] [runs per mission] [map override]).
// Shows whether each objective is reachable and roughly how long it takes.
import { BotManager } from '../src/shared/ai/botManager';
import { mapById } from '../src/shared/map';
import { Game } from '../src/shared/sim/game';
import { MISSIONS } from '../src/shared/story/campaign';
import { missionConfig, MissionRunner, populateMission } from '../src/shared/story/mission';
import type { Difficulty } from '../src/shared/sim/types';

const only = process.argv[2];
const diff = (process.argv[3] ?? 'hard') as Difficulty;
const shift = Number(process.argv[4] ?? 0);
const runs = Math.max(1, Number(process.argv[5] ?? 1));
const mapOverride = process.argv[6];
let wins = 0, total = 0;
for (const m of MISSIONS.filter((x) => !only || x.id === only)) for (let r = 0; r < runs; r++) {
  total++;
  const game = new Game(mapById(mapOverride || m.map), missionConfig(m), 11 + r * 7);
  const bots = new BotManager(game, 5 + r * 13);
  const you = populateMission(game, bots, m, { name: 'You', controller: 'bot', difficulty: diff, loadout: { primary: 'vk7', secondary: m.forced?.secondary ?? 'p4', q: 'volt', e: 'gravity', gear: 'mags', ...m.forced } }, shift);
  // the stand-in keeps the mission's forced kit even though it is a bot slot
  if (m.forced) bots.loadoutOverrides.set(you, m.forced);
  const run = new MissionRunner(game, m, you);
  for (let i = 0; i < (m.timeLimit + 60) * 30 && !run.progress.done; i++) { bots.update(); game.step(); run.step(1 / 30); }
  const p = run.progress;
  if (p.won) wins++;
  console.log(`${m.id.padEnd(4)} ${m.title.padEnd(16)} ${p.won ? 'WON ' : 'LOST'} stars=${p.stars} ${p.value.toFixed(0)}/${p.goal} t=${p.elapsed.toFixed(0)}s deaths=${p.deaths}${p.failReason ? ' (' + p.failReason + ')' : ''}`);
}
console.log(`${wins}/${total} mission runs won by the bot stand-in`);
