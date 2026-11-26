import { KartEvent, KartPhysics, PHYSICS_DT, createInput } from '../physics/KartPhysics.ts';
import type { SplineTrack } from '../track/SplineTrack.ts';
import { NeuralAgent } from './NeuralAgent.ts';

/**
 * Headless episode runner shared by the offline trainer and the verifier.
 * Fitness = metres of spline progress
 *         + time bonus for finishing the target laps
 *         + small reward per mini-turbo (encourages genuine hop-drifting)
 *         − penalty per wall impact
 *         − 120 for falling off a wall-less track (which also ends the episode).
 */
export interface EpisodeResult {
  fitness: number;
  meters: number;
  laps: number;
  time: number;
  lapTimes: number[];
  wallHits: number;
  boosts: number;
  stalled: boolean;
  fell: boolean;
}

export interface EpisodeOptions {
  startT: number;
  lateral: number;
  laps: number;
  maxTime: number;
}

export function runEpisode(
  track: SplineTrack,
  genome: ArrayLike<number>,
  opts: EpisodeOptions,
  kart = new KartPhysics(track),
  agent = new NeuralAgent(genome),
): EpisodeResult {
  agent.mlp.setWeights(genome);
  kart.reset(opts.startT, opts.lateral);
  const input = createInput();
  const start = kart.lap.progress;
  const maxSteps = Math.round(opts.maxTime / PHYSICS_DT);
  let hits = 0;
  let boosts = 0;
  let checkProgress = start;
  let stalled = false;
  let fell = false;
  const lapTimes: number[] = [];
  let step = 0;
  for (; step < maxSteps; step++) {
    agent.act(kart, input);
    kart.step(input, PHYSICS_DT);
    const e = kart.consumeEvents();
    if (e & KartEvent.WALL && kart.lastWallImpact > 1.5) hits++;
    if (e & KartEvent.BOOST) boosts++;
    if (e & KartEvent.FALL) {
      fell = true;
      step++;
      break;
    }
    if (e & KartEvent.LAP) {
      lapTimes.push(kart.lap.lastLapTime);
      if (kart.lap.lapsCompleted >= opts.laps) {
        step++;
        break;
      }
    }
    // Stall detection: less than 6 m of progress in 2 s ⇒ stop the episode.
    if (step % 120 === 119) {
      if ((kart.lap.progress - checkProgress) * track.length < 6) {
        stalled = true;
        step++;
        break;
      }
      checkProgress = kart.lap.progress;
    }
  }
  const time = step * PHYSICS_DT;
  const meters = (kart.lap.progress - start) * track.length;
  const finished = kart.lap.lapsCompleted >= opts.laps;
  const fitness =
    meters + (finished ? (opts.maxTime - time) * 40 : 0) + boosts * 12 - hits * 10 - (stalled ? 50 : 0) - (fell ? 120 : 0);
  return { fitness, meters, laps: kart.lap.lapsCompleted, time, lapTimes, wallHits: hits, boosts, stalled, fell };
}

/** Starting grid: 4 slots, 2 abreast, behind the start/finish line. */
export function gridSlot(track: SplineTrack, slot: number): { t: number; lateral: number } {
  const back = 8 + slot * 6;
  return { t: 1 - back / track.length, lateral: slot % 2 === 0 ? -3.5 : 3.5 };
}
