import { NUM_WEIGHTS, N_HIDDEN, N_IN, N_OUT } from './NeuralAgent.ts';

/**
 * Minimal genetic algorithm for fixed-topology MLP genomes (neuroevolution).
 *  - Elitism: top-K genomes copied unchanged.
 *  - Tournament selection → uniform crossover → Gaussian mutation.
 * DOM-free and seedable: used by the offline trainer (scripts/train.ts) and by
 * the live "Watch AI Learn" mode.
 */

export interface GAConfig {
  populationSize: number;
  eliteCount: number;
  tournamentSize: number;
  crossoverRate: number;
  mutationRate: number;
  mutationSigma: number;
}

export const DEFAULT_GA: GAConfig = {
  populationSize: 20,
  eliteCount: 4,
  tournamentSize: 3,
  crossoverRate: 0.7,
  mutationRate: 0.12,
  mutationSigma: 0.25,
};

/** Small fast seedable PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rand: () => number): number {
  let u = 0;
  while (u === 0) u = rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Xavier-style random initialisation, layer by layer. */
export function randomGenome(rand: () => number): Float32Array {
  const g = new Float32Array(NUM_WEIGHTS);
  let k = 0;
  const s1 = Math.sqrt(1 / N_IN);
  for (let i = 0; i < N_IN * N_HIDDEN; i++) g[k++] = gaussian(rand) * s1;
  for (let i = 0; i < N_HIDDEN; i++) g[k++] = 0;
  const s2 = Math.sqrt(1 / N_HIDDEN);
  for (let i = 0; i < N_HIDDEN * N_OUT; i++) g[k++] = gaussian(rand) * s2;
  for (let i = 0; i < N_OUT; i++) g[k++] = 0;
  return g;
}

export class Population {
  readonly cfg: GAConfig;
  genomes: Float32Array[];
  fitness: Float64Array;
  generation = 0;
  bestGenome: Float32Array;
  bestFitness = -Infinity;
  /** Best fitness of each completed generation. */
  readonly history: number[] = [];
  private readonly rand: () => number;

  /**
   * @param seedGenome optional starting point: the population is seeded with
   *   mutated copies of it (used for fine-tuning / retraining).
   */
  constructor(cfg: Partial<GAConfig> = {}, seed = 1, seedGenome?: ArrayLike<number>) {
    this.cfg = { ...DEFAULT_GA, ...cfg };
    this.rand = mulberry32(seed);
    const n = this.cfg.populationSize;
    this.genomes = [];
    for (let i = 0; i < n; i++) {
      if (seedGenome) {
        const g = Float32Array.from(seedGenome);
        if (i > 0) this.mutate(g, 0.3, this.cfg.mutationSigma);
        this.genomes.push(g);
      } else {
        this.genomes.push(randomGenome(this.rand));
      }
    }
    this.fitness = new Float64Array(n);
    this.bestGenome = Float32Array.from(this.genomes[0]);
  }

  private mutate(g: Float32Array, rate: number, sigma: number): void {
    for (let i = 0; i < g.length; i++) {
      if (this.rand() < rate) g[i] += gaussian(this.rand) * sigma;
    }
  }

  private tournament(order: number[]): Float32Array {
    // order = indices sorted best→worst; smaller rank wins
    let best = Infinity;
    for (let i = 0; i < this.cfg.tournamentSize; i++) {
      best = Math.min(best, Math.floor(this.rand() * order.length));
    }
    return this.genomes[order[best]];
  }

  /** Indices sorted from best to worst fitness. */
  ranking(): number[] {
    return [...this.genomes.keys()].sort((a, b) => this.fitness[b] - this.fitness[a]);
  }

  /** Breed the next generation from the current fitness values. */
  evolve(): void {
    const order = this.ranking();
    const top = order[0];
    this.history.push(this.fitness[top]);
    if (this.fitness[top] > this.bestFitness) {
      this.bestFitness = this.fitness[top];
      this.bestGenome = Float32Array.from(this.genomes[top]);
    }

    const next: Float32Array[] = [];
    for (let i = 0; i < this.cfg.eliteCount; i++) next.push(Float32Array.from(this.genomes[order[i]]));
    while (next.length < this.genomes.length) {
      const a = this.tournament(order);
      const child = Float32Array.from(a);
      if (this.rand() < this.cfg.crossoverRate) {
        const b = this.tournament(order);
        for (let i = 0; i < child.length; i++) if (this.rand() < 0.5) child[i] = b[i];
      }
      // Adaptive-ish: occasionally make a big exploratory jump.
      const big = this.rand() < 0.1;
      this.mutate(child, big ? 0.3 : this.cfg.mutationRate, big ? this.cfg.mutationSigma * 2 : this.cfg.mutationSigma);
      next.push(child);
    }
    this.genomes = next;
    this.fitness = new Float64Array(next.length);
    this.generation++;
  }
}
