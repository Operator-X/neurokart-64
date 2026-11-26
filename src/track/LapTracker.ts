/**
 * Continuous race progress + lap counting with sector anti-cheat.
 *
 * progress is a continuous score (lap + t): it increases going forward,
 * decreases going backwards, and is what race standings are sorted by.
 * A lap only counts once all three intermediate sectors (t = .25/.5/.75) have
 * been passed in the current lap, and single-step jumps larger than 5 % of a
 * lap are ignored (projection glitches / teleports can't skip track).
 */
const MAX_STEP = 0.05;

export class LapTracker {
  progress = 0;
  lapsCompleted = 0;
  sectorMask = 0;
  raceTime = 0;
  lapStartTime = 0;
  lastLapTime = 0;
  bestLapTime = Infinity;
  private lastT = 0;

  /** Start on the grid at lap fraction t (behind the line ⇒ t close to 1). */
  reset(t: number): void {
    this.lastT = t;
    this.progress = t > 0.5 ? t - 1 : t;
    this.lapsCompleted = 0;
    this.sectorMask = 0;
    this.raceTime = 0;
    this.lapStartTime = 0;
    this.lastLapTime = 0;
    this.bestLapTime = Infinity;
  }

  /** Advance with the kart's new lap fraction. Returns true when a lap completes. */
  update(t: number, dt: number): boolean {
    this.raceTime += dt;
    let d = t - this.lastT;
    if (d > 0.5) d -= 1;
    if (d < -0.5) d += 1;
    this.lastT = t;
    if (Math.abs(d) > MAX_STEP) return false;
    this.progress += d;

    const frac = this.progress - this.lapsCompleted;
    for (let k = 1; k <= 3; k++) if (frac >= k / 4) this.sectorMask |= 1 << (k - 1);

    if (frac >= 1 && this.sectorMask === 7) {
      this.lapsCompleted++;
      this.sectorMask = 0;
      this.lastLapTime = this.raceTime - this.lapStartTime;
      this.bestLapTime = Math.min(this.bestLapTime, this.lastLapTime);
      this.lapStartTime = this.raceTime;
      return true;
    }
    return false;
  }

  get currentLap(): number {
    return this.lapsCompleted + 1;
  }

  get lapTime(): number {
    return this.raceTime - this.lapStartTime;
  }
}
