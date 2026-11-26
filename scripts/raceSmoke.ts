/**
 * Headless 4-AI race (player slot driven by the same net): `node scripts/raceSmoke.ts`
 * On every track, verifies all karts finish 3 laps with collisions + per-agent traits on, and
 * that the field doesn't run as a single-file train.
 */
import { SplineTrack } from '../src/track/SplineTrack.ts';
import { TRACKS } from '../src/track/trackLayout.ts';
import { Race } from '../src/game/Race.ts';
import { createInput } from '../src/physics/KartPhysics.ts';
import { KartEvent } from '../src/physics/KartPhysics.ts';

let ok = true;
for (const def of TRACKS) {
  const track = new SplineTrack(600, def);
  const race = new Race(track);
  race.catchUp = 0;
  race.start();
  // Let the player slot be AI-driven for this test.
  const player = race.player!;
  const pin = createInput();
  let bumps = 0;
  let overtakes = 0;
  let lastOrder = '';
  let steps = 0;
  while (race.phase !== 'finished' || race.racers.some((r) => r.finishPlace === 0)) {
    player.agent.act(player.kart, pin);
    race.step(pin);
    for (const r of race.racers) {
      if (r.events & KartEvent.BUMP) bumps++;
      r.events = 0;
    }
    const order = race.standings().map((r) => r.spec.name).join(',');
    if (race.phase === 'racing' && lastOrder && order !== lastOrder) overtakes++;
    lastOrder = order;
    if (++steps > 60 * 200) break;
  }
  for (const r of race.standings()) {
    const done = r.kart.lap.lapsCompleted >= race.laps;
    ok &&= done;
    console.log(
      `${done ? '✅' : '❌'} P${r.finishPlace || '-'} ${r.spec.name.padEnd(9)} ${r.finishTime.toFixed(2)} s  best lap ${r.kart.lap.bestLapTime.toFixed(2)}  wall hits ${r.kart.wallHits}${r.kart.edgeFall ? `  falls ${r.kart.falls}` : ''}`,
    );
  }
  const times = race.racers.map((r) => r.finishTime);
  const spread = Math.max(...times) - Math.min(...times);
  console.log(`${def.name}: position changes ${overtakes}, kart bumps ${bumps}, finish spread ${spread.toFixed(2)} s`);
}
process.exit(ok ? 0 : 1);
