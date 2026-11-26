/**
 * Headless "Watch AI Learn": `node scripts/learnSmoke.ts [--gens 40] [--seed N]`
 * Evolves 20 random brains with the exact live-mode code and checks they learn
 * to complete laps within a reasonable number of generations.
 */
import { SplineTrack } from '../src/track/SplineTrack.ts';
import { LiveEvolution } from '../src/ai/LiveEvolution.ts';

const args = process.argv.slice(2);
const arg = (n: string, d: number) => (args.includes(`--${n}`) ? Number(args[args.indexOf(`--${n}`) + 1]) : d);
const GENS = arg('gens', 20);
const SEEDS = args.includes('--seed') ? [arg('seed', 1)] : [1, 2];
const track = new SplineTrack(600);
let ok = true;
for (const seed of SEEDS) {
  const evo = new LiveEvolution(track, seed);
  let firstLapGen = -1;
  const t0 = performance.now();
  while (evo.history.length < GENS) {
    const s = evo.step();
    if (!s) continue;
    if (firstLapGen < 0 && s.bestLaps >= 1) firstLapGen = s.generation;
    if (s.generation % 5 === 0 || s.generation === GENS - 1)
      console.log(`seed ${seed} gen ${String(s.generation).padStart(3)} best ${s.best.toFixed(0).padStart(5)} mean ${s.mean.toFixed(0).padStart(5)} m ${s.bestMeters.toFixed(0).padStart(4)} laps ${s.bestLaps} fin ${s.finishers} lap ${isFinite(s.bestLap) ? s.bestLap.toFixed(2) : '-'}`);
  }
  console.log(`seed ${seed}: first full lap at gen ${firstLapGen}, best lap ${evo.bestLapEver.toFixed(2)} s, cpu ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  ok &&= firstLapGen >= 0 && evo.history.at(-1)!.finishers > 0;
}
process.exit(ok ? 0 : 1);
