import { KartEvent, KartPhysics, PHYSICS_DT, createInput, type KartInput } from '../physics/KartPhysics.ts';
import type { SplineTrack } from '../track/SplineTrack.ts';
import { NeuralAgent } from './NeuralAgent.ts';
import { Population, type GAConfig } from './NeuroEvolution.ts';
import { gridSlot } from './evaluate.ts';

/**
 * Live, step-by-step neuroevolution ("Watch AI Learn"). DOM-free.
 *
 * A generation = every genome in the population driving its own ghost kart
 * simultaneously (no kart-kart collisions) for up to `maxTime` seconds of sim
 * time. A ghost is eliminated when it stalls (< 6 m progress in 2 s) and
 * finishes when it completes `laps` laps. Fitness is exactly the offline
 * trainer's (see evaluate.ts), so what you watch is the same algorithm that
 * produced the pretrained rivals, just with a tiny population, from scratch.
 */
export interface Ghost {
  readonly index: number;
  readonly kart: KartPhysics;
  readonly agent: NeuralAgent;
  readonly input: KartInput;
  alive: boolean;
  finished: boolean;
  /** Survived unchanged from the previous generation's top-K. */
  elite: boolean;
  hits: number;
  boosts: number;
  fell: boolean;
  steps: number;
  fitness: number;
  private_start: number;
  private_check: number;
}

export interface GenerationStats {
  generation: number;
  best: number;
  mean: number;
  bestMeters: number;
  bestLaps: number;
  /** Fastest single lap any ghost set this generation (Infinity if none). */
  bestLap: number;
  finishers: number;
  /** Genomes of the top 3, best first (copies). */
  top: Float32Array[];
}

export const LEARN_GA: Partial<GAConfig> = {
  populationSize: 20,
  eliteCount: 4,
  tournamentSize: 3,
  crossoverRate: 0.7,
  mutationRate: 0.15,
  mutationSigma: 0.35,
};

export class LiveEvolution {
  readonly track: SplineTrack;
  readonly laps = 2;
  readonly maxTime = 60;
  pop!: Population;
  readonly ghosts: Ghost[];
  simTime = 0;
  readonly history: GenerationStats[] = [];
  bestLapEver = Infinity;
  private readonly start: { t: number; lateral: number };
  private seed: number;

  constructor(track: SplineTrack, seed = (Math.random() * 1e9) | 0) {
    this.track = track;
    this.seed = seed;
    const n = LEARN_GA.populationSize!;
    this.ghosts = Array.from({ length: n }, (_, index) => ({
      index,
      kart: new KartPhysics(track),
      agent: new NeuralAgent(new Float32Array(113)),
      input: createInput(),
      alive: true,
      finished: false,
      elite: false,
      hits: 0,
      boosts: 0,
      fell: false,
      steps: 0,
      fitness: 0,
      private_start: 0,
      private_check: 0,
    }));
    const s = gridSlot(track, 0);
    this.start = { t: s.t, lateral: 0 };
    this.reset(seed);
  }

  get generation(): number {
    return this.pop.generation;
  }

  get aliveCount(): number {
    let n = 0;
    for (const g of this.ghosts) if (g.alive) n++;
    return n;
  }

  /** Throw everything away and start again from random brains. */
  reset(seed = this.seed + 1): void {
    this.seed = seed;
    this.pop = new Population(LEARN_GA, seed);
    this.history.length = 0;
    this.bestLapEver = Infinity;
    this.startGeneration();
  }

  private startGeneration(): void {
    this.simTime = 0;
    const eliteN = this.pop.cfg.eliteCount;
    for (const g of this.ghosts) {
      g.agent.mlp.setWeights(this.pop.genomes[g.index]);
      g.kart.barriers = true;
      g.kart.reset(this.start.t, this.start.lateral);
      g.alive = true;
      g.finished = false;
      g.elite = this.pop.generation > 0 && g.index < eliteN; // Population keeps elites first
      g.hits = g.boosts = g.steps = 0;
      g.fell = false;
      g.fitness = 0;
      g.private_start = g.private_check = g.kart.lap.progress;
    }
  }

  /** Metres of progress so far (live fitness proxy for the leaderboard). */
  meters(g: Ghost): number {
    return (g.kart.lap.progress - g.private_start) * this.track.length;
  }

  /** Front-most ghost still running (or overall front-most if all are done). */
  leader(): Ghost {
    let best: Ghost | null = null;
    for (const g of this.ghosts) {
      if (!g.alive && best?.alive) continue;
      if (!best || (g.alive && !best.alive) || g.kart.lap.progress > best.kart.lap.progress) best = g;
    }
    return best!;
  }

  /**
   * Advance every running ghost by one physics step. Returns the finished
   * generation's stats when this step ended a generation (and the next one has
   * already been bred and placed on the grid), otherwise null.
   */
  step(): GenerationStats | null {
    const dt = PHYSICS_DT;
    this.simTime += dt;
    for (const g of this.ghosts) {
      if (!g.alive) continue;
      const k = g.kart;
      g.agent.act(k, g.input);
      k.step(g.input, dt);
      g.steps++;
      const e = k.consumeEvents();
      if (e & KartEvent.WALL && k.lastWallImpact > 1.5) g.hits++;
      if (e & KartEvent.BOOST) g.boosts++;
      if (e & KartEvent.FALL) {
        // Wall-less track: falling off eliminates the ghost (and costs fitness).
        g.fell = true;
        this.finish(g, false);
        continue;
      }
      if (e & KartEvent.LAP) {
        this.bestLapEver = Math.min(this.bestLapEver, k.lap.lastLapTime);
        if (k.lap.lapsCompleted >= this.laps) {
          g.finished = true;
          this.finish(g, false);
          continue;
        }
      }
      if (g.steps % 120 === 0) {
        if ((k.lap.progress - g.private_check) * this.track.length < 6) {
          this.finish(g, true);
          continue;
        }
        g.private_check = k.lap.progress;
      }
    }
    if (this.simTime >= this.maxTime || this.aliveCount === 0) return this.endGeneration();
    return null;
  }

  private finish(g: Ghost, stalled: boolean): void {
    g.alive = false;
    const time = g.steps * PHYSICS_DT;
    g.fitness =
      this.meters(g) +
      (g.finished ? (this.maxTime - time) * 40 : 0) +
      g.boosts * 12 -
      g.hits * 10 -
      (stalled ? 50 : 0) -
      (g.fell ? 120 : 0);
  }

  private endGeneration(): GenerationStats {
    for (const g of this.ghosts) if (g.alive) this.finish(g, false);
    let sum = 0;
    let bestLap = Infinity;
    let finishers = 0;
    for (const g of this.ghosts) {
      this.pop.fitness[g.index] = g.fitness;
      sum += g.fitness;
      if (g.kart.lap.bestLapTime > 0) bestLap = Math.min(bestLap, g.kart.lap.bestLapTime);
      if (g.finished) finishers++;
    }
    const order = this.pop.ranking();
    const top = this.ghosts[order[0]];
    const stats: GenerationStats = {
      generation: this.pop.generation,
      best: top.fitness,
      mean: sum / this.ghosts.length,
      bestMeters: this.meters(top),
      bestLaps: top.kart.lap.lapsCompleted,
      bestLap,
      finishers,
      top: order.slice(0, 3).map((i) => Float32Array.from(this.pop.genomes[i])),
    };
    this.history.push(stats);
    this.pop.evolve();
    this.startGeneration();
    return stats;
  }
}
