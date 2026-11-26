import * as THREE from 'three';
import { SplineTrack, createProjection, type TrackJump, type TrackProjection } from '../track/SplineTrack.ts';
import { TRACK_CURB_WIDTH } from '../track/trackLayout.ts';
import { LapTracker } from '../track/LapTracker.ts';

/**
 * Deterministic fixed-timestep arcade kart controller with a hop-to-drift and
 * mini-turbo system.
 *
 * Model
 *  - `yaw` is the *drive heading*: the direction the kart is travelling in.
 *    Planar velocity is stored in that frame as forward (fs) and lateral (ls)
 *    parts; lateral velocity (from bounces / drift exits) is damped by tyre grip.
 *  - While drifting, the visible chassis is rotated away from the drive heading
 *    by `slip` (±22°). So velocity angle and chassis angle are decoupled, and
 *    steering only changes how tight the drift arc is:
 *        yawRate = dir · ω_max · f(v) · (BASE + RANGE · steer·dir)
 *    Steering into the drift (steer·dir = +1) tightens it; counter-steering
 *    (−1) widens it, but it still curves the same way.
 *  - The kart stays on the road via the track projection; a hop is a vertical
 *    offset above the surface (v_y = +5.5 m/s, g = −22 m/s² ⇒ 0.5 s airtime).
 *
 * No DOM access: this runs headless for AI training.
 */

export const PHYSICS_DT = 1 / 60;

export interface KartInput {
  steer: number; // [-1, 1], + = right
  throttle: number; // [0, 1]
  brake: number; // [0, 1] (brake / reverse)
  hop: boolean; // hop / drift button held
}

export function createInput(): KartInput {
  return { steer: 0, throttle: 0, brake: 0, hop: false };
}

export interface KartTuning {
  maxSpeed: number;
  accel: number;
  brakeDecel: number;
  reverseAccel: number;
  reverseMax: number;
  coastDecel: number;
  turnRate: number;
  airControl: number;
  grip: number;
  recoverGrip: number;
  hopImpulse: number;
  gravity: number;
  driftMinSpeedFrac: number;
  driftBase: number;
  driftRange: number;
  driftSlip: number;
  driftDrag: number;
  miniTurbo1: number;
  miniTurbo2: number;
  restitution: number;
  radius: number;
  slopeFactor: number;
}

export const DEFAULT_TUNING: KartTuning = {
  maxSpeed: 31, // m/s ≈ 112 km/h
  accel: 17,
  brakeDecel: 30,
  reverseAccel: 12,
  reverseMax: 9,
  coastDecel: 5,
  turnRate: 2.25, // rad/s peak
  airControl: 0.55,
  grip: 9,
  recoverGrip: 3,
  hopImpulse: 5.5,
  gravity: 22,
  driftMinSpeedFrac: 0.45,
  driftBase: 0.55, // neutral drift ≈ 39 m radius at top speed (corners here are 20–60 m)
  driftRange: 0.45, // counter-steer ≈ 210 m (nearly straight) … into ≈ 21 m (tightest hairpin)
  driftSlip: THREE.MathUtils.degToRad(22),
  driftDrag: 0.05,
  miniTurbo1: 0.65, // seconds of (neutral-steer) charge
  miniTurbo2: 1.35,
  restitution: 0.45,
  radius: 0.95,
  slopeFactor: 0.6,
};

/** Seconds spent falling before the kart is put back on the road. */
export const FALL_TIME = 1.1;

/** Drift charge stage. 0 = blue sparks, 1 = orange (mini-turbo), 2 = purple (ultra). */
export type DriftStage = 0 | 1 | 2;
export const DRIFT_STAGE_NAMES = ['BLUE', 'ORANGE', 'ULTRA'] as const;

export const KartEvent = {
  HOP: 1,
  LAND: 2,
  DRIFT_START: 4,
  STAGE_UP: 8,
  BOOST: 16,
  WALL: 32,
  LAP: 64,
  DRIFT_CANCEL: 128,
  BUMP: 256,
  /** Left the road on a wall-less track. */
  FALL: 512,
  /** Put back on the road after a fall. */
  RESPAWN: 1024,
} as const;

const tmpV = new THREE.Vector3();

export class KartPhysics {
  readonly track: SplineTrack;
  readonly tuning: KartTuning;

  // --- Kinematic state
  readonly position = new THREE.Vector3();
  readonly prevPosition = new THREE.Vector3();
  yaw = 0;
  prevYaw = 0;
  vx = 0;
  vz = 0;
  hopHeight = 0;
  vy = 0;
  grounded = true;

  // --- Driver state
  steerSmoothed = 0;
  throttle = 0;
  private hopHeld = false;

  // --- Drift / boost state
  driftDir = 0; // -1 left, 0 none, +1 right
  driftCharge = 0;
  driftStage: DriftStage = 0;
  /** Visual chassis angle relative to the drive heading (rad). */
  slip = 0;
  prevSlip = 0;
  boostTimer = 0;
  boostMult = 0;
  boostStage: DriftStage = 0;
  private recoverTimer = 0;

  // --- Telemetry
  yawRate = 0;
  lateralG = 0;
  forwardSpeed = 0;
  wheelSpin = 0;
  wallHits = 0;
  lastWallImpact = 0;
  lastBumpImpact = 0;
  /** Outward normal (flat) of the last wall contact, for spark placement. */
  readonly lastWallNormal = new THREE.Vector3();

  /** Events since the last consumeEvents() (bitmask of KartEvent). */
  events = 0;

  readonly proj: TrackProjection = createProjection();
  readonly lap = new LapTracker();
  /** Disable to test the drift state machine without wall contact. */
  barriers = true;
  /** Wall-less track: leaving the road means falling (set from the track). */
  readonly edgeFall: boolean;
  falling = false;
  /** Ballistic flight off a ramp lip (over a jump gap). */
  flying = false;
  fallTime = 0;
  falls = 0;
  /** Last spline t where the kart was safely on the road (respawn point). */
  private lastSafeT = 0;

  constructor(track: SplineTrack, tuning: Partial<KartTuning> = {}) {
    this.track = track;
    this.tuning = { ...DEFAULT_TUNING, ...tuning };
    this.barriers = track.walls;
    this.edgeFall = !track.walls;
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  get isDrifting(): boolean {
    return this.driftDir !== 0;
  }

  get isBoosting(): boolean {
    return this.boostTimer > 0;
  }

  /** Slip angle between chassis and velocity, degrees (signed). */
  get slipDeg(): number {
    return THREE.MathUtils.radToDeg(this.slip + Math.atan2(this.lateralVel(), Math.max(0.5, this.forwardSpeed)));
  }

  consumeEvents(): number {
    const e = this.events;
    this.events = 0;
    return e;
  }

  /** Place the kart on the track at lap fraction t, facing along the track. */
  reset(t: number, lateral = 0): void {
    const track = this.track;
    track.pointAt(t, lateral, this.position);
    track.project(this.position, this.proj);
    this.yaw = Math.atan2(this.proj.tangent.z, this.proj.tangent.x);
    this.prevYaw = this.yaw;
    this.prevPosition.copy(this.position);
    this.vx = this.vz = this.vy = 0;
    this.hopHeight = 0;
    this.grounded = true;
    this.driftDir = 0;
    this.driftCharge = 0;
    this.driftStage = 0;
    this.slip = this.prevSlip = 0;
    this.boostTimer = 0;
    this.boostMult = 0;
    this.recoverTimer = 0;
    this.steerSmoothed = 0;
    this.wallHits = 0;
    this.falls = 0;
    this.falling = false;
    this.flying = false;
    this.fallTime = 0;
    this.lastSafeT = this.proj.t;
    this.events = 0;
    this.lap.reset(this.proj.t);
  }

  /** Put the kart back on the centre line at its current progress (keeps lap state). */
  respawn(): void {
    const t = this.falling ? this.lastSafeT : this.proj.t;
    this.falling = false;
    this.flying = false;
    this.fallTime = 0;
    this.driftCharge = 0;
    this.driftStage = 0;
    this.track.pointAt(t, 0, this.position);
    this.prevPosition.copy(this.position);
    this.track.project(this.position, this.proj, this.proj.index);
    this.yaw = this.prevYaw = Math.atan2(this.proj.tangent.z, this.proj.tangent.x);
    this.vx = this.vz = this.vy = 0;
    this.hopHeight = 0;
    this.grounded = true;
    this.driftDir = 0;
    this.slip = this.prevSlip = 0;
    this.boostTimer = 0;
  }

  private lateralVel(): number {
    return -this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw);
  }

  step(input: KartInput, dt = PHYSICS_DT): void {
    const tu = this.tuning;
    this.prevPosition.copy(this.position);
    this.prevYaw = this.yaw;
    this.prevSlip = this.slip;
    this.throttle = input.throttle;

    if (this.falling) {
      this.stepFalling(dt);
      return;
    }
    if (this.flying) {
      this.stepFlying(input, dt);
      return;
    }

    this.steerSmoothed += (input.steer - this.steerSmoothed) * Math.min(1, dt * 11);
    const steer = this.steerSmoothed;

    // --- Decompose velocity into the drive frame
    let c = Math.cos(this.yaw);
    let s = Math.sin(this.yaw);
    let fs = this.vx * c + this.vz * s;
    let ls = -this.vx * s + this.vz * c;

    const boosting = this.boostTimer > 0;
    const maxEff = tu.maxSpeed * (1 + (boosting ? this.boostMult : 0));

    // --- Longitudinal: throttle / brake / reverse / coast
    if (input.brake > 0) {
      if (fs > 0.5) fs = Math.max(0, fs - tu.brakeDecel * input.brake * dt);
      else fs = Math.max(-tu.reverseMax, fs - tu.reverseAccel * input.brake * dt);
    } else if (input.throttle > 0 || boosting) {
      const thr = boosting ? 1 : input.throttle;
      if (fs < maxEff) {
        const r = THREE.MathUtils.clamp(fs / maxEff, 0, 1);
        fs = Math.min(maxEff, fs + (tu.accel * (1 - r * r) + (boosting ? tu.accel * 1.2 : 0)) * thr * dt);
      }
    } else {
      fs -= Math.sign(fs) * Math.min(Math.abs(fs), tu.coastDecel * dt);
    }
    if (fs > maxEff) fs -= (fs - maxEff) * 1.6 * dt; // bleed off excess after a boost

    // Gravity along slopes (uphill slows, downhill speeds up).
    const T = this.proj.tangent;
    const tFlat = Math.hypot(T.x, T.z) || 1;
    fs -= 9.8 * tu.slopeFactor * T.y * ((c * T.x + s * T.z) / tFlat) * dt;

    // --- Hop
    const hopPressed = input.hop && !this.hopHeld;
    this.hopHeld = input.hop;
    // No hopping on a ramp: a hop at the lip would clear the gap without a boost.
    if (hopPressed && this.grounded && this.track.liftAt(this.proj.s) <= 0.01) {
      this.vy = tu.hopImpulse;
      this.grounded = false;
      this.events |= KartEvent.HOP;
    }
    if (!this.grounded) {
      this.vy -= tu.gravity * dt;
      this.hopHeight += this.vy * dt;
      if (this.hopHeight <= 0) {
        this.hopHeight = 0;
        this.vy = 0;
        this.grounded = true;
        this.events |= KartEvent.LAND;
        // Landing with the button held and a direction pressed locks a drift.
        if (input.hop && Math.abs(input.steer) > 0.3 && fs > tu.driftMinSpeedFrac * tu.maxSpeed) {
          this.driftDir = Math.sign(input.steer);
          this.driftCharge = 0;
          this.driftStage = 0;
          this.events |= KartEvent.DRIFT_START;
        }
      }
    }

    // --- Drift state machine
    if (this.driftDir !== 0) {
      if (!input.hop) {
        // Release: fire mini-turbo if charged.
        if (this.driftStage >= 1) fs = this.fireBoost(this.driftStage, fs);
        this.endDrift();
      } else if (fs < tu.driftMinSpeedFrac * 0.6 * tu.maxSpeed) {
        this.endDrift();
        this.events |= KartEvent.DRIFT_CANCEL;
      } else {
        const into = THREE.MathUtils.clamp(steer * this.driftDir, -1, 1);
        // Charge rate: 0.8× counter-steering … 1.0× neutral … 1.2× full into the turn.
        // Active steering either way charges faster (rewards working the drift).
        this.driftCharge += dt * (1 + 0.3 * Math.abs(into));
        const stage: DriftStage =
          this.driftCharge >= tu.miniTurbo2 ? 2 : this.driftCharge >= tu.miniTurbo1 ? 1 : 0;
        if (stage > this.driftStage) {
          this.driftStage = stage;
          this.events |= KartEvent.STAGE_UP;
        }
        fs -= fs * tu.driftDrag * dt;
      }
    }

    // --- Yaw rate
    const absF = Math.abs(fs);
    const speedFactor =
      THREE.MathUtils.clamp(absF / 6, 0, 1) * (1 - 0.35 * THREE.MathUtils.clamp(absF / tu.maxSpeed, 0, 1.3));
    let slipTarget = 0;
    if (this.driftDir !== 0) {
      const into = THREE.MathUtils.clamp(steer * this.driftDir, -1, 1);
      this.yawRate = this.driftDir * tu.turnRate * speedFactor * (tu.driftBase + tu.driftRange * into);
      slipTarget = this.driftDir * tu.driftSlip * (0.85 + 0.25 * into);
    } else {
      const dirSign = fs >= 0 ? 1 : -1;
      this.yawRate = steer * tu.turnRate * speedFactor * dirSign * (this.grounded ? 1 : tu.airControl);
    }
    this.slip += (slipTarget - this.slip) * Math.min(1, dt * (this.driftDir !== 0 ? 7 : 9));

    // --- Lateral grip
    const grip = this.recoverTimer > 0 ? tu.recoverGrip : tu.grip;
    ls *= Math.exp(-grip * dt);
    this.recoverTimer = Math.max(0, this.recoverTimer - dt);

    // --- Rotate drive frame and rebuild velocity
    this.yaw += this.yawRate * dt;
    c = Math.cos(this.yaw);
    s = Math.sin(this.yaw);
    this.vx = fs * c - ls * s;
    this.vz = fs * s + ls * c;
    this.forwardSpeed = fs;
    this.lateralG = (fs * this.yawRate) / 9.81;

    // --- Boost timer
    if (this.boostTimer > 0) {
      this.boostTimer -= dt;
      if (this.boostTimer <= 0) {
        this.boostTimer = 0;
        this.boostMult = 0;
      }
    }

    // --- Integrate + track constraints
    this.position.x += this.vx * dt;
    this.position.z += this.vz * dt;
    this.track.project(this.position, this.proj, this.proj.index);
    if (this.barriers) this.resolveBarrier(dt);

    const p = this.proj;
    // Past a ramp lip: launch into a ballistic jump over the gap.
    if (this.track.jumps.length > 0) {
      const j = this.track.gapAt(p.s);
      if (j && fs > 0) {
        this.launch(j, fs);
        return;
      }
    }
    if (this.edgeFall) {
      const edge = p.halfWidth + TRACK_CURB_WIDTH;
      if (Math.abs(p.lateral) > edge + 0.3 && this.hopHeight < 1) {
        this.startFall();
        return;
      }
      if (Math.abs(p.lateral) < p.halfWidth) this.lastSafeT = p.t;
    }
    this.position.y = p.center.y + p.right.y * p.lateral + this.track.liftAt(p.s) + this.hopHeight;
    this.wheelSpin += fs * dt;

    if (this.lap.update(p.t, dt)) this.events |= KartEvent.LAP;
  }

  /** Leave the lip of a ramp: the surface slope becomes the launch angle. */
  private launch(j: TrackJump, fs: number): void {
    const p = this.proj;
    this.position.y = p.center.y + p.right.y * p.lateral + j.height;
    this.vy = fs * j.slope;
    this.flying = true;
    this.grounded = false;
    this.hopHeight = 0;
    if (this.driftDir !== 0) this.endDrift();
    this.events |= KartEvent.HOP;
  }

  /** In the air over a gap: gravity, slight air steering; land on the far side or fall. */
  private stepFlying(input: KartInput, dt: number): void {
    const tu = this.tuning;
    this.vy -= tu.gravity * dt;
    // Limited air control: rotate heading and velocity together.
    const turn = this.steerSmoothed * tu.turnRate * 0.3 * dt;
    this.steerSmoothed += (input.steer - this.steerSmoothed) * Math.min(1, dt * 11);
    this.yaw += turn;
    const c = Math.cos(turn);
    const sn = Math.sin(turn);
    const vx = this.vx * c - this.vz * sn;
    this.vz = this.vx * sn + this.vz * c;
    this.vx = vx;
    this.yawRate = turn / dt;
    this.slip *= Math.exp(-6 * dt);
    if (this.boostTimer > 0) {
      this.boostTimer = Math.max(0, this.boostTimer - dt);
      if (this.boostTimer === 0) this.boostMult = 0;
    }
    this.position.x += this.vx * dt;
    this.position.y += this.vy * dt;
    this.position.z += this.vz * dt;
    this.track.project(this.position, this.proj, this.proj.index);
    const p = this.proj;
    const surf = p.center.y + p.right.y * p.lateral + this.track.liftAt(p.s);
    const j = this.track.gapAt(p.s);
    // Fall if off the side, sunk below the gap's edge, or arriving under the landing lip.
    const under = this.position.y < surf - (j ? 1 : 0.6);
    if (Math.abs(p.lateral) > p.halfWidth + TRACK_CURB_WIDTH + 0.3 || under) {
      this.startFall(j); // keeps the current height (still flagged as flying)
      this.flying = false;
      return;
    }
    if (!j && this.position.y <= surf && this.vy <= 0) {
      this.position.y = surf;
      this.flying = false;
      this.grounded = true;
      if (this.vy < -10) {
        // Hard landing scrubs a little speed.
        this.vx *= 0.92;
        this.vz *= 0.92;
      }
      this.vy = 0;
      this.events |= KartEvent.LAND;
    }
    this.forwardSpeed = this.vx * Math.cos(this.yaw) + this.vz * Math.sin(this.yaw);
    this.lateralG = 0;
    if (this.lap.update(p.t, dt)) this.events |= KartEvent.LAP;
  }

  private startFall(intoGap: TrackJump | null = null): void {
    const p = this.proj;
    // A missed jump respawns on the far side (with the fall penalty), so nobody gets stuck.
    if (intoGap) this.lastSafeT = ((intoGap.gapEndS + 4) / this.track.length) % 1;
    if (!this.flying) this.position.y = p.center.y + p.right.y * p.lateral + this.hopHeight;
    this.falling = true;
    this.fallTime = 0;
    this.grounded = false;
    this.vy = Math.min(this.vy, 0);
    this.hopHeight = 0;
    if (this.driftDir !== 0) this.endDrift();
    this.boostTimer = 0;
    this.boostMult = 0;
    this.falls++;
    this.events |= KartEvent.FALL;
  }

  /** Ballistic fall into the void, then back onto the road ~1.1 s later. */
  private stepFalling(dt: number): void {
    this.fallTime += dt;
    this.vy -= this.tuning.gravity * dt;
    const drag = Math.exp(-0.6 * dt);
    this.vx *= drag;
    this.vz *= drag;
    this.position.x += this.vx * dt;
    this.position.y += this.vy * dt;
    this.position.z += this.vz * dt;
    this.yaw += this.yawRate * 0.6 * dt; // keep spinning a little
    this.forwardSpeed = 0;
    this.lateralG = 0;
    if (this.fallTime >= FALL_TIME) {
      this.respawn();
      this.events |= KartEvent.RESPAWN;
    }
  }

  private fireBoost(stage: DriftStage, fs: number): number {
    const tu = this.tuning;
    const mult = stage === 2 ? 0.4 : 0.25;
    this.boostMult = Math.max(this.boostTimer > 0 ? this.boostMult : 0, mult);
    this.boostTimer = stage === 2 ? 1.6 : 1.1;
    this.boostStage = stage;
    this.events |= KartEvent.BOOST;
    const cap = tu.maxSpeed * (1 + mult);
    return Math.max(fs, Math.min(fs * (1 + mult), cap));
  }

  private endDrift(): void {
    this.driftDir = 0;
    this.driftCharge = 0;
    this.driftStage = 0;
    this.recoverTimer = 0.2;
  }

  /**
   * Barrier: clamp inside the wall, reflect the outward velocity component
   * (restitution 0.45), scrape tangential speed and nudge the nose along the wall.
   */
  private resolveBarrier(dt: number): void {
    const p = this.proj;
    const limit = p.halfWidth + TRACK_CURB_WIDTH - this.tuning.radius;
    const absLat = Math.abs(p.lateral);
    if (absLat <= limit) return;

    const side = Math.sign(p.lateral);
    let nx = p.right.x * side;
    let nz = p.right.z * side;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const pen = absLat - limit;
    this.position.x -= nx * pen;
    this.position.z -= nz * pen;
    p.lateral = side * limit;

    const vn = this.vx * nx + this.vz * nz;
    if (vn > 0) {
      const e = this.tuning.restitution;
      this.vx -= (1 + e) * vn * nx;
      this.vz -= (1 + e) * vn * nz;
      // Tangential scrape proportional to impact.
      const scrape = 1 - Math.min(0.35, vn * 0.03);
      const vt = this.vx * -nz + this.vz * nx;
      const vnn = this.vx * nx + this.vz * nz;
      this.vx = (-nz * vt) * scrape + nx * vnn;
      this.vz = (nx * vt) * scrape + nz * vnn;

      // Nose follows the wall a bit so the kart doesn't stay pinned.
      const tyaw = Math.atan2(p.tangent.z, p.tangent.x);
      let d = angleDelta(tyaw, this.yaw);
      if (Math.abs(d) > Math.PI / 2) d = angleDelta(tyaw + Math.PI, this.yaw);
      this.yaw += d * Math.min(0.5, vn / 20);

      this.lastWallImpact = vn;
      this.lastWallNormal.set(nx, 0, nz);
      this.wallHits++;
      this.events |= KartEvent.WALL;
      if (vn > 7 && this.driftDir !== 0) {
        this.endDrift();
        this.events |= KartEvent.DRIFT_CANCEL;
      }
    }
    // Continuous scrape while touching.
    const k = Math.exp(-1.2 * dt);
    this.vx *= k;
    this.vz *= k;
  }

  /** Current chassis forward direction in world space (flat). */
  chassisForward(out: THREE.Vector3 = tmpV): THREE.Vector3 {
    const a = this.yaw + this.slip;
    return out.set(Math.cos(a), 0, Math.sin(a));
  }
}

/** Shortest signed angle a − b in (−π, π]. */
export function angleDelta(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDelta(b, a) * t;
}
