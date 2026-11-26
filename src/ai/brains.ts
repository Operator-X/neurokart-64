import { PRETRAINED_BEST_LAPS, PRETRAINED_WEIGHTS } from './pretrainedWeights.ts';
import { VOID_BEST_LAPS, VOID_WEIGHTS } from './voidWeights.ts';
import { ABYSS_BEST_LAPS, ABYSS_WEIGHTS } from './abyssWeights.ts';

/**
 * Which network drives on which track. The generalist (trained on Neon Rainbow
 * only) handles every walled track zero-shot; wall-less tracks can register a
 * specialist fine-tuned with a fall penalty.
 */
interface Brain {
  weights: readonly number[];
  bestLaps: Readonly<Record<string, number>>;
}

const GENERALIST: Brain = { weights: PRETRAINED_WEIGHTS, bestLaps: PRETRAINED_BEST_LAPS };
const SPECIALISTS: Record<string, Brain> = {
  // Fine-tuned from the generalist on Void Spiral with a −120 fall penalty;
  // verified fall-free from all 4 grid slots.
  void: { weights: VOID_WEIGHTS, bestLaps: VOID_BEST_LAPS },
  // Fine-tuned on Neon Abyss: verified to clear all three jumps (incl. the
  // ULTRA-only gap) for 3 laps from all 4 grid slots with no falls.
  abyss: { weights: ABYSS_WEIGHTS, bestLaps: ABYSS_BEST_LAPS },
};

export function brainFor(trackId: string): readonly number[] {
  return (SPECIALISTS[trackId] ?? GENERALIST).weights;
}

export function hasSpecialist(trackId: string): boolean {
  return trackId in SPECIALISTS;
}

/** Rivals' best lap on a track (0 if unknown). */
export function rivalsBestLap(trackId: string): number {
  return (SPECIALISTS[trackId] ?? GENERALIST).bestLaps[trackId] ?? 0;
}
