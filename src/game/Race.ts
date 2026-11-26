import { KartEvent, KartPhysics, PHYSICS_DT, createInput, type KartInput } from '../physics/KartPhysics.ts';
import { resolveKartCollisions } from '../physics/KartCollisions.ts';
import type { SplineTrack } from '../track/SplineTrack.ts';
import { NeuralAgent, type AgentTraits } from '../ai/NeuralAgent.ts';
import { brainFor } from '../ai/brains.ts';
import { gridSlot } from '../ai/evaluate.ts';
import { mulberry32 } from '../ai/NeuroEvolution.ts';

/**
 * Race manager (DOM-free): grid, 3-2-1 countdown, stepping the player + AI
 * karts, kart collisions, stall recovery, lap/finish bookkeeping, standings.
 */
export interface RacerSpec {
  name: string;
  colors: { body: number; accent: number; helmet: number };
  isPlayer: boolean;
  /** Online opponent: its kart is driven by network snapshots, never simulated here. */
  isRemote?: boolean;
  traits?: Partial<AgentTraits>;
}

export interface Racer {
  readonly index: number;
  readonly spec: RacerSpec;
  readonly kart: KartPhysics;
  /** Brain for AI karts; the player gets one too (it takes over after the finish). */
  readonly agent: NeuralAgent;
  readonly input: KartInput;
  finishPlace: number; // 0 = still racing
  finishTime: number;
  /** Events accumulated across physics steps since the last render frame. */
  events: number;
  private_stallCheck: number;
  private_stallTimer: number;
}

export type RacePhase = 'ready' | 'countdown' | 'racing' | 'finished';

export const RACE_LAPS = 3;
const COUNTDOWN = 3.2;

export const DEFAULT_ROSTER: RacerSpec[] = [
  { name: 'AXON', colors: { body: 0x00e5ff, accent: 0xff2bd6, helmet: 0x101020 }, isPlayer: false, traits: { speedMul: 1.0, steerBias: 0.0, noise: 0.03 } },
  { name: 'SYNAPSE', colors: { body: 0xffd23f, accent: 0x7c4dff, helmet: 0xffffff }, isPlayer: false, traits: { speedMul: 0.985, steerBias: 0.025, noise: 0.05 } },
  { name: 'DENDRITE', colors: { body: 0x39ff88, accent: 0xff6a00, helmet: 0x202030 }, isPlayer: false, traits: { speedMul: 0.97, steerBias: -0.025, noise: 0.06 } },
  { name: 'YOU', colors: { body: 0xff2bd6, accent: 0x00e5ff, helmet: 0xf4f4ff }, isPlayer: true },
];

/** Kart colours by room slot, so every screen paints each player the same. */
const SLOT_COLORS: RacerSpec['colors'][] = [
  { body: 0xff2bd6, accent: 0x00e5ff, helmet: 0xf4f4ff },
  { body: 0xff8a1f, accent: 0x00e5ff, helmet: 0x101020 },
  { body: 0x39ff88, accent: 0xff6a00, helmet: 0x202030 },
  { body: 0x00e5ff, accent: 0xff2bd6, helmet: 0x101020 },
];

/**
 * Room roster, in grid-slot order (identical on every client). The local human
 * is the player; other humans are remote; bots are AI on the host and remote
 * (driven by the host's snapshots) everywhere else.
 */
export function roomRoster(
  slots: { slot: number; kind: 'human' | 'bot'; name: string }[],
  mySlot: number,
  isHost: boolean,
): RacerSpec[] {
  return [...slots]
    .sort((a, b) => a.slot - b.slot)
    .map((s) => ({
      name: s.slot === mySlot ? 'YOU' : s.name,
      colors: SLOT_COLORS[s.slot % SLOT_COLORS.length],
      isPlayer: s.slot === mySlot,
      isRemote: s.slot !== mySlot && !(isHost && s.kind === 'bot'),
      traits: s.kind === 'bot' ? { speedMul: 0.985, noise: 0.04 } : undefined,
    }));
}

export class Race {
  readonly track: SplineTrack;
  readonly racers: Racer[];
  phase: RacePhase = 'countdown';
  countdown = COUNTDOWN;
  raceTime = 0;
  /** Rubber-band strength (0 = off). Gently keeps AI near the player. */
  catchUp = 1;
  /** Laps for this race (wall-less / long tracks race fewer). */
  readonly laps: number;
  /** Tag shown next to AI names ('NN' = shipped pretrained brain, 'G12' = evolved live). */
  brainLabel = 'NN';
  /** Attract mode (main menu): the player's kart is driven by its neural net too. */
  autopilot = false;
  private finishCount = 0;
  private readonly karts: KartPhysics[];
  private readonly rand = mulberry32(1234);
  private readonly baseMaxSpeed: number[];

  constructor(track: SplineTrack, roster: RacerSpec[] = DEFAULT_ROSTER, laps?: number) {
    this.track = track;
    this.laps = laps ?? track.def.laps ?? RACE_LAPS;
    this.racers = roster.map((spec, index) => ({
      index,
      spec,
      kart: new KartPhysics(track),
      agent: new NeuralAgent(brainFor(track.def.id), spec.traits),
      input: createInput(),
      finishPlace: 0,
      finishTime: 0,
      events: 0,
      private_stallCheck: 0,
      private_stallTimer: 0,
    }));
    this.karts = this.racers.map((r) => r.kart);
    this.baseMaxSpeed = this.racers.map((r) => r.kart.tuning.maxSpeed * (r.agent.traits.speedMul ?? 1));
    this.reset();
    this.phase = 'ready'; // wait on the grid until start()
  }

  /**
   * Swap the rivals' brains: pass genomes (best first; reused round-robin) to
   * race brains evolved in "Watch AI Learn", or null for the pretrained ones.
   */
  setRivalBrains(genomes: ArrayLike<number>[] | null, label = 'NN'): void {
    let j = 0;
    for (const r of this.racers) {
      if (r.spec.isPlayer) continue;
      r.agent.mlp.setWeights(genomes ? genomes[j++ % genomes.length] : brainFor(this.track.def.id));
    }
    this.brainLabel = genomes ? label : 'NN';
  }

  /** Back to the grid, waiting for start(). */
  toGrid(): void {
    this.reset();
    this.phase = 'ready';
  }

  /** Go straight to racing (attract mode / tutorial: no 3-2-1). */
  skipCountdown(): void {
    if (this.phase !== 'countdown' && this.phase !== 'ready') return;
    this.phase = 'racing';
    for (const r of this.racers) r.kart.lap.reset(r.kart.proj.t);
  }

  /** Begin the countdown (from the title card). */
  start(): void {
    if (this.phase === 'ready') this.phase = 'countdown';
  }

  get player(): Racer | undefined {
    return this.racers.find((r) => r.spec.isPlayer);
  }

  reset(): void {
    this.racers.forEach((r, i) => {
      const s = gridSlot(this.track, i);
      r.kart.reset(s.t, s.lateral);
      r.kart.tuning.maxSpeed = this.baseMaxSpeed[i];
      r.finishPlace = 0;
      r.finishTime = 0;
      r.events = 0;
      r.private_stallCheck = r.kart.lap.progress;
      r.private_stallTimer = 0;
    });
    this.phase = 'countdown';
    this.countdown = COUNTDOWN;
    this.raceTime = 0;
    this.finishCount = 0;
  }

  /** Advance one fixed physics step. */
  step(playerInput: KartInput): void {
    const dt = PHYSICS_DT;
    if (this.phase === 'ready') return;
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.phase = 'racing';
        for (const r of this.racers) r.kart.lap.reset(r.kart.proj.t); // lap clocks start at GO
      }
      return;
    }
    this.raceTime += dt;
    const player = this.player;

    for (const r of this.racers) {
      const k = r.kart;
      if (r.spec.isPlayer && r.finishPlace === 0 && !this.autopilot) {
        Object.assign(r.input, playerInput);
      } else if (r.spec.isRemote) {
        continue; // state comes from the network (RemoteKart.apply)
      } else {
        r.agent.act(k, r.input, this.rand);
        if (!r.spec.isPlayer && player && this.catchUp > 0 && r.finishPlace === 0) {
          // Rubber band: ±4 % top speed depending on gap to the player (in laps).
          const gap = player.kart.lap.progress - k.lap.progress;
          const mul = 1 + Math.max(-0.04, Math.min(0.05, gap * 0.25)) * this.catchUp;
          k.tuning.maxSpeed = this.baseMaxSpeed[r.index] * mul;
        }
      }
      k.step(r.input, dt);
    }
    resolveKartCollisions(this.karts);

    for (const r of this.racers) {
      const e = r.kart.consumeEvents();
      r.events |= e;
      if (e & KartEvent.LAP && r.finishPlace === 0 && r.kart.lap.lapsCompleted >= this.laps) {
        r.finishPlace = ++this.finishCount;
        r.finishTime = this.raceTime;
        if (r.spec.isPlayer) this.phase = 'finished';
      }
      // Stall recovery for AI (and the auto-driven player after the finish).
      if (!r.spec.isRemote && (!r.spec.isPlayer || r.finishPlace > 0 || this.autopilot)) {
        r.private_stallTimer += dt;
        if (r.private_stallTimer >= 3) {
          if ((r.kart.lap.progress - r.private_stallCheck) * this.track.length < 5) r.kart.respawn();
          r.private_stallCheck = r.kart.lap.progress;
          r.private_stallTimer = 0;
        }
      }
    }
    if (this.finishCount === this.racers.length) this.phase = 'finished';
  }

  /** The online opponent reported crossing the line after `time` s of racing. */
  remoteFinished(r: Racer, time: number): void {
    if (r.finishPlace > 0 || this.phase === 'ready' || this.phase === 'countdown') return;
    r.finishPlace = ++this.finishCount;
    r.finishTime = time;
    if (this.finishCount === this.racers.length) this.phase = 'finished';
  }

  /** Racers ordered by race position (finished first, then by progress). */
  standings(): Racer[] {
    return [...this.racers].sort((a, b) => {
      // Finish time, not arrival order: the remote's result arrives ~latency late.
      if (a.finishPlace && b.finishPlace) return a.finishTime - b.finishTime || a.finishPlace - b.finishPlace;
      if (a.finishPlace) return -1;
      if (b.finishPlace) return 1;
      return b.kart.lap.progress - a.kart.lap.progress;
    });
  }

  positionOf(r: Racer): number {
    return this.standings().indexOf(r) + 1;
  }
}
