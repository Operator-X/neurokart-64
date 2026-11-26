/**
 * Offline neuroevolution trainer: `npm run train`
 *
 *   node scripts/train.ts [--gens 150] [--pop 120] [--seed 7] [--finetune]
 *                         [--tracks void] [--laps 1] [--slots 0,1,2,3] [--name VOID] [--out file]
 * --tracks restricts training/verification to some track ids (specialists);
 * --name sets the exported constant prefix (VOID → VOID_WEIGHTS).
 *
 * Evolves the 7→10→3 MLP driver headlessly against the exact same physics and
 * track code the browser uses, on EVERY track in TRACKS (one generalist
 * driver), then VERIFIES the champion (3 laps from every grid slot of every
 * track, no stalls) before writing src/ai/pretrainedWeights.ts.
 * --finetune seeds the population from the current pretrained weights
 * (use after changing DEFAULT_TUNING).
 */
import fs from 'node:fs';
import path from 'node:path';
import { SplineTrack } from '../src/track/SplineTrack.ts';
import { TRACKS } from '../src/track/trackLayout.ts';
import { KartPhysics } from '../src/physics/KartPhysics.ts';
import { NeuralAgent, NUM_WEIGHTS } from '../src/ai/NeuralAgent.ts';
import { Population } from '../src/ai/NeuroEvolution.ts';
import { gridSlot, runEpisode, type EpisodeResult } from '../src/ai/evaluate.ts';

const args = process.argv.slice(2);
const arg = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const GENS = arg('gens', 150);
const POP = arg('pop', 120);
const SEED = arg('seed', 7);
const FINETUNE = args.includes('--finetune');
const WEIGHTS = path.resolve(import.meta.dirname, '../src/ai/pretrainedWeights.ts');
// --out lets you train into a scratch file and compare before replacing the shipped weights.
const OUT = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : WEIGHTS;

const trackIds = args.includes('--tracks') ? args[args.indexOf('--tracks') + 1].split(',') : TRACKS.map((t) => t.id);
const TRAIN_LAPS = arg('laps', 2);
// --slots 0,1,2,3 trains from more grid positions (robustness for specialists).
const TRAIN_SLOTS = args.includes('--slots') ? args[args.indexOf('--slots') + 1].split(',').map(Number) : [0, 3];
const NAME = args.includes('--name') ? args[args.indexOf('--name') + 1] : 'PRETRAINED';
const tracks = TRACKS.filter((d) => trackIds.includes(d.id)).map((def) => new SplineTrack(600, def));
const karts = tracks.map((t) => new KartPhysics(t));
const agent = new NeuralAgent(new Float32Array(NUM_WEIGHTS));
/** Episode time budget scales with track length (finish bonus stays comparable). */
const budget = (t: SplineTrack, laps: number) => (laps * 35 * t.length) / 916;

let seedGenome: number[] | undefined;
if (FINETUNE) {
  const src = fs.readFileSync(WEIGHTS, 'utf8');
  const m = src.match(/PRETRAINED_WEIGHTS[^=]*=\s*\[([\s\S]*?)\]/);
  if (m) seedGenome = m[1].split(',').map(Number).filter((x) => !Number.isNaN(x));
  console.log(`Fine-tuning from existing weights (${seedGenome?.length} params)`);
}

const pop = new Population(
  { populationSize: POP, eliteCount: 6, tournamentSize: 4, mutationRate: 0.1, mutationSigma: 0.3 },
  SEED,
  seedGenome,
);

// Training curriculum: 2 laps from two different grid slots (left / right), on every track.
const evalGenome = (g: Float32Array): { fit: number; r: EpisodeResult } => {
  let fit = 0;
  let n = 0;
  let r!: EpisodeResult;
  tracks.forEach((track, ti) => {
    for (const slot of TRAIN_SLOTS) {
      const s = gridSlot(track, slot);
      const res = runEpisode(track, g, { startT: s.t, lateral: s.lateral, laps: TRAIN_LAPS, maxTime: budget(track, TRAIN_LAPS) }, karts[ti], agent);
      // Normalise by track length so long tracks don't dominate the average.
      fit += (res.fitness * 916) / track.length;
      n++;
      if (ti === 0 && slot === 0) r = res;
    }
  });
  return { fit: fit / n, r };
};

console.log(`Training: pop ${POP}, ${GENS} generations, ${NUM_WEIGHTS} weights, seed ${SEED}, tracks ${tracks.map((t) => t.def.id).join('/')}`);
const t0 = performance.now();
for (let gen = 0; gen < GENS; gen++) {
  let best = -Infinity;
  let bestR: EpisodeResult | null = null;
  for (let i = 0; i < pop.genomes.length; i++) {
    const { fit, r } = evalGenome(pop.genomes[i]);
    pop.fitness[i] = fit;
    if (fit > best) {
      best = fit;
      bestR = r;
    }
  }
  if (gen % 5 === 0 || gen === GENS - 1) {
    const r = bestR!;
    console.log(
      `gen ${String(gen).padStart(3)}  best ${best.toFixed(0).padStart(6)}  laps ${r.laps}  ` +
        `${r.lapTimes.map((t) => t.toFixed(2)).join('/') || '-'}  hits ${r.wallHits}  boosts ${r.boosts}  ` +
        `${((performance.now() - t0) / 1000).toFixed(0)}s`,
    );
  }
  pop.evolve();
}

// --- Verification: champion must complete 3 laps from all 4 grid slots of every track.
const champion = pop.bestGenome;
console.log('\nVerifying champion (full race distance from each grid slot, every track, no falls)…');
let ok = true;
const bestLaps: Record<string, number> = {};
tracks.forEach((track, ti) => {
  const laps: number[] = [];
  for (let slot = 0; slot < 4; slot++) {
    const s = gridSlot(track, slot);
    const raceLaps = track.def.laps ?? 3;
    const r = runEpisode(track, champion, { startT: s.t, lateral: s.lateral, laps: raceLaps, maxTime: budget(track, raceLaps) * 1.6 }, karts[ti], agent);
    const pass = r.laps >= raceLaps && !r.stalled && !r.fell;
    ok &&= pass;
    laps.push(...r.lapTimes);
    console.log(
      `  ${track.def.id.padEnd(9)} slot ${slot}: ${pass ? 'PASS' : 'FAIL'}  laps ${r.lapTimes.map((t) => t.toFixed(2)).join(' / ')}  ` +
        `hits ${r.wallHits}  mini-turbos ${r.boosts}${r.fell ? '  FELL' : ''}`,
    );
  }
  bestLaps[track.def.id] = Math.min(...laps);
});
if (!ok) {
  console.error('\n❌ Champion failed verification — weights NOT written. Try more --gens or another --seed.');
  process.exit(1);
}
const best = bestLaps[tracks[0].def.id];
const file = `/**
 * Pre-trained policy weights for the 7→10→3 MLP driver (trained on: ${tracks.map((t) => t.def.id).join(', ')}).
 * AUTO-GENERATED by scripts/train.ts — do not edit by hand.
 * Verified: full race distance, no falls, from all 4 grid slots on every listed track.
 * Best laps ${JSON.stringify(Object.fromEntries(Object.entries(bestLaps).map(([k, v]) => [k, Number(v.toFixed(2))])))}.
 * Generated ${new Date().toISOString()} (pop ${POP}, ${GENS} gens, seed ${SEED}${FINETUNE ? ', fine-tuned' : ''}).
 */
export const ${NAME}_BEST_LAP = ${best.toFixed(3)};
/** Best lap per track id. */
export const ${NAME}_BEST_LAPS: Readonly<Record<string, number>> = ${JSON.stringify(
  Object.fromEntries(Object.entries(bestLaps).map(([k, v]) => [k, Number(v.toFixed(3))])),
)};
export const ${NAME}_WEIGHTS: readonly number[] = [
${Array.from(champion, (w) => w.toFixed(5)).join(', ')}
];
`;
fs.writeFileSync(OUT, file);
console.log(`\n✅ Wrote ${path.relative(process.cwd(), OUT)} (best lap ${best.toFixed(2)} s)`);
