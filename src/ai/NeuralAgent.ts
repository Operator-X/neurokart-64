import type { KartInput, KartPhysics } from '../physics/KartPhysics.ts';
import { NUM_INPUTS, NUM_RAYS, senseInto } from './Sensors.ts';

/**
 * Tiny feed-forward policy network: 7 → 10 (tanh) → 3 (tanh).
 * Pure Float32Array maths, no allocations per forward pass.
 *
 * Outputs
 *   o0 → steer        = o0                ∈ [−1, 1]
 *   o1 → throttle     = (o1 + 1) / 2      ∈ [0, 1]   (very low ⇒ light brake)
 *   o2 → driftTrigger = o2 > 0            ∈ {0, 1}   (hop / hold-to-drift button)
 *
 * Genome layout (113 floats): W1[10×7] | b1[10] | W2[3×10] | b2[3]
 */
export const N_IN = NUM_INPUTS;
export const N_HIDDEN = 10;
export const N_OUT = 3;
export const NUM_WEIGHTS = N_IN * N_HIDDEN + N_HIDDEN + N_HIDDEN * N_OUT + N_OUT;

export class MLP {
  readonly weights: Float32Array;
  readonly input = new Float32Array(N_IN);
  readonly hidden = new Float32Array(N_HIDDEN);
  readonly output = new Float32Array(N_OUT);

  constructor(weights: ArrayLike<number>) {
    if (weights.length !== NUM_WEIGHTS) throw new Error(`MLP expects ${NUM_WEIGHTS} weights, got ${weights.length}`);
    this.weights = Float32Array.from(weights);
  }

  setWeights(weights: ArrayLike<number>): void {
    this.weights.set(weights);
  }

  forward(): Float32Array {
    const w = this.weights;
    const x = this.input;
    let k = 0;
    const b1 = N_IN * N_HIDDEN;
    for (let h = 0; h < N_HIDDEN; h++) {
      let acc = w[b1 + h];
      for (let i = 0; i < N_IN; i++) acc += w[k++] * x[i];
      this.hidden[h] = Math.tanh(acc);
    }
    k = b1 + N_HIDDEN;
    const b2 = k + N_HIDDEN * N_OUT;
    for (let o = 0; o < N_OUT; o++) {
      let acc = w[b2 + o];
      for (let h = 0; h < N_HIDDEN; h++) acc += w[k++] * this.hidden[h];
      this.output[o] = Math.tanh(acc);
    }
    return this.output;
  }
}

/** Per-driver personality so the three rivals don't drive as an identical train. */
export interface AgentTraits {
  /** Multiplier on the kart's top speed. */
  speedMul: number;
  /** Multiplier on the steering output. */
  steerGain: number;
  /** Constant lateral steering bias (prefers a slightly different line). */
  steerBias: number;
  /** Std-dev of per-step steering noise. */
  noise: number;
}

export const DEFAULT_TRAITS: AgentTraits = { speedMul: 1, steerGain: 1, steerBias: 0, noise: 0 };

export class NeuralAgent {
  readonly mlp: MLP;
  readonly traits: AgentTraits;
  /** Last ray distances in metres (for the telemetry overlay). */
  readonly rayDist = new Float32Array(NUM_RAYS);
  /** Last decoded actions (for telemetry). */
  steer = 0;
  throttle = 0;
  drift = false;

  constructor(weights: ArrayLike<number>, traits: Partial<AgentTraits> = {}) {
    this.mlp = new MLP(weights);
    this.traits = { ...DEFAULT_TRAITS, ...traits };
  }

  /**
   * Run the network on a kart it isn't driving (human player, online rival,
   * karts waiting on the grid) so telemetry shows what it *would* do.
   */
  observe(kart: KartPhysics): void {
    senseInto(kart, this.mlp.input, this.rayDist);
    const o = this.mlp.forward();
    this.steer = Math.max(-1, Math.min(1, o[0] * this.traits.steerGain + this.traits.steerBias));
    this.throttle = (o[1] + 1) / 2;
    this.drift = o[2] > 0;
  }

  act(kart: KartPhysics, out: KartInput, rand: () => number = Math.random): KartInput {
    senseInto(kart, this.mlp.input, this.rayDist);
    const o = this.mlp.forward();
    const t = this.traits;
    let steer = o[0] * t.steerGain + t.steerBias;
    if (t.noise > 0) steer += (rand() - 0.5) * 2 * t.noise;
    this.steer = Math.max(-1, Math.min(1, steer));
    this.throttle = (o[1] + 1) / 2;
    this.drift = o[2] > 0;
    out.steer = this.steer;
    out.throttle = this.throttle;
    out.brake = this.throttle < 0.08 && kart.forwardSpeed > 12 ? 0.6 : 0;
    out.hop = this.drift;
    return out;
  }
}
