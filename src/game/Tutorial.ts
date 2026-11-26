import { KartEvent, type KartPhysics } from '../physics/KartPhysics.ts';

/**
 * Interactive tutorial (DOM-free). Each step watches the real kart state and
 * events, so it can't be "clicked through": you actually have to hop, drift and
 * fire mini-turbos. Contextual hints explain why an attempt didn't count.
 */
export interface TutorialStep {
  id: string;
  title: string;
  /** HTML (may contain <kbd>). */
  text: string;
  /** Informational step: completes on its own / with Enter. */
  info?: boolean;
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  { id: 'throttle', title: 'Throttle', text: 'Hold <kbd>↑</kbd> or <kbd>W</kbd> to accelerate. Reach <b>60 km/h</b>.' },
  { id: 'steer', title: 'Steer', text: 'Steer with <kbd>←</kbd> <kbd>→</kbd> or <kbd>A</kbd> <kbd>D</kbd>. Follow the track for <b>200 m</b>.' },
  { id: 'hop', title: 'Hop', text: 'Tap <kbd>Space</kbd> to hop. Hop <b>3 times</b>.' },
  {
    id: 'drift',
    title: 'Drift',
    text: 'At speed, <b>hold</b> <kbd>Space</kbd> and steer: you hop, and land in a drift. Keep it going for <b>1.5 s</b>.',
  },
  {
    id: 'mt1',
    title: 'Mini-turbo',
    text: 'Drift until the charge bar under the speedometer turns <b class="stage-1">ORANGE</b>, then <b>release</b> <kbd>Space</kbd> for a boost.',
  },
  {
    id: 'mt2',
    title: 'Ultra mini-turbo',
    text: 'Hold a drift even longer, until the bar turns <b class="stage-2">ULTRA</b>, then release. Tip: keep steering while you drift, either way, to charge faster. Counter-steer to straighten the arc.',
  },
  {
    id: 'vision',
    title: 'See what the AI sees',
    info: true,
    text: 'Those coloured rays are <b>lidar</b>: the 5 distances a neural rival "sees" (green = clear, red = wall). The panel on the right is a <b>live brain scan</b>: what a rival\'s network would do in your seat.',
  },
  { id: 'lap', title: 'Finish the lap', text: 'Cross the <b>start / finish gantry</b> to complete the tutorial.' },
];

export class Tutorial {
  index = 0;
  progress = 0;
  hint = '';
  done = false;
  /** Seconds left on the "✓ step complete" beat before the next step. */
  celebrate = 0;
  /** Set for one update when a step completes (for sound / UI). */
  completedNow = false;
  private readonly trackLength: number;
  private stepTime = 0;
  private hintTimer = 0;
  private p0 = 0;
  private count = 0;
  private driftTime = 0;
  private wasDrifting = false;
  private pendingAdvance = false;

  constructor(trackLength: number) {
    this.trackLength = trackLength;
  }

  get step(): TutorialStep {
    return TUTORIAL_STEPS[Math.min(this.index, TUTORIAL_STEPS.length - 1)];
  }

  start(k: KartPhysics): void {
    this.index = 0;
    this.done = false;
    this.begin(k);
  }

  private begin(k: KartPhysics): void {
    this.progress = 0;
    this.stepTime = 0;
    this.count = 0;
    this.driftTime = 0;
    this.p0 = k.lap.progress;
    this.hint = '';
    this.hintTimer = 0;
    this.pendingAdvance = false;
  }

  private say(hint: string): void {
    this.hint = hint;
    this.hintTimer = 3.5;
  }

  private complete(): void {
    this.progress = 1;
    this.celebrate = 1.0;
    this.completedNow = true;
    this.pendingAdvance = true;
    this.hint = '';
  }

  /** Skip the current step (or acknowledge an info step). */
  skip(): void {
    if (!this.done && !this.pendingAdvance) this.complete();
  }

  update(k: KartPhysics, ev: number, dt: number): void {
    this.completedNow = false;
    if (this.done) return;
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hint = '';
    }
    if (this.pendingAdvance) {
      this.celebrate -= dt;
      if (this.celebrate <= 0) {
        this.index++;
        if (this.index >= TUTORIAL_STEPS.length) this.done = true;
        else this.begin(k);
      }
      return;
    }
    this.stepTime += dt;
    const kmh = k.speed * 3.6;
    const minDriftKmh = k.tuning.maxSpeed * k.tuning.driftMinSpeedFrac * 3.6;

    switch (this.step.id) {
      case 'throttle':
        this.progress = kmh / 60;
        if (kmh >= 60) this.complete();
        break;
      case 'steer': {
        const m = (k.lap.progress - this.p0) * this.trackLength;
        this.progress = Math.max(0, m / 200);
        if (m >= 200) this.complete();
        else if (ev & KartEvent.WALL && k.lastWallImpact > 3) this.say('Ouch. Ease off the throttle into corners.');
        break;
      }
      case 'hop':
        if (ev & KartEvent.HOP) this.count++;
        this.progress = this.count / 3;
        if (this.count >= 3) this.complete();
        break;
      case 'drift':
        if (k.isDrifting) this.driftTime += dt;
        this.progress = this.driftTime / 1.5;
        if (this.driftTime >= 1.5) this.complete();
        else if (ev & KartEvent.LAND && !k.isDrifting) {
          if (kmh < minDriftKmh) this.say(`Faster! Drifts need over ${Math.round(minDriftKmh)} km/h.`);
          else if (Math.abs(k.steerSmoothed) < 0.3) this.say('Hold a direction (← or →) while you land to lock the drift.');
          else this.say('Keep holding Space as you land.');
        }
        break;
      case 'mt1':
        this.progress = k.isDrifting ? Math.min(0.95, k.driftCharge / k.tuning.miniTurbo1) : this.progress * 0.98;
        if (ev & KartEvent.BOOST && k.boostStage >= 1) this.complete();
        else if (this.wasDrifting && !k.isDrifting && !(ev & KartEvent.BOOST)) this.say('Released too early: wait for ORANGE.');
        break;
      case 'mt2':
        this.progress = k.isDrifting ? Math.min(0.95, k.driftCharge / k.tuning.miniTurbo2) : this.progress * 0.98;
        if (ev & KartEvent.BOOST && k.boostStage === 2) this.complete();
        else if (ev & KartEvent.BOOST) this.say('That was orange. Hold even longer, until ULTRA.');
        else if (this.wasDrifting && !k.isDrifting) this.say('Released too early. Keep steering (either way) to charge faster.');
        break;
      case 'vision':
        this.progress = this.stepTime / 9;
        if (this.stepTime >= 9) this.complete();
        break;
      case 'lap':
        this.progress = Math.max(0, k.lap.progress - k.lap.lapsCompleted);
        if (ev & KartEvent.LAP) this.complete();
        break;
    }
    this.progress = Math.min(1, this.progress);
    this.wasDrifting = k.isDrifting;
  }
}
