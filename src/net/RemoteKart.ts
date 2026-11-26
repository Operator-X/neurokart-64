import { lerpAngle, type DriftStage, type KartPhysics } from '../physics/KartPhysics.ts';

/**
 * Snapshot codec + interpolation buffer for the remote player's kart.
 *
 * Each client simulates only its own kart and sends a compact numeric snapshot
 * at 25 Hz. The receiver renders the remote kart INTERP_DELAY ms in the past,
 * interpolating between the two snapshots that bracket that instant (position
 * lerp, shortest-arc yaw lerp), so 40 ms send gaps and network jitter are
 * invisible. If packets stop, it extrapolates by velocity for up to 120 ms then holds.
 */
export const SEND_HZ = 25;
const INTERP_DELAY = 100; // ms
const MAX_EXTRAPOLATE = 120; // ms

// Snapshot layout
const X = 0, Y = 1, Z = 2, YAW = 3, SLIP = 4, HOP = 5, VX = 6, VZ = 7, STEER = 8, DDIR = 9, DSTAGE = 10,
  BOOST = 11, BSTAGE = 12, PROG = 13, LAPS = 14, EV = 15, FIN = 16, THROT = 17, GROUND = 18, BEST = 19;

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function encodeKart(k: KartPhysics, events: number, finishTime: number): number[] {
  return [
    r3(k.position.x), r3(k.position.y), r3(k.position.z), r3(k.yaw), r3(k.slip), r3(k.hopHeight),
    r3(k.vx), r3(k.vz), r3(k.steerSmoothed), k.driftDir, k.driftStage, r3(k.boostTimer), k.boostStage,
    Math.round(k.lap.progress * 1e5) / 1e5, k.lap.lapsCompleted, events, r3(finishTime), r3(k.throttle),
    k.grounded ? 1 : 0, Number.isFinite(k.lap.bestLapTime) ? r3(k.lap.bestLapTime) : 0,
  ];
}

interface Snap {
  t: number;
  d: number[];
}

export class RemoteKart {
  private readonly buf: Snap[] = [];
  /** Kart events (boost, wall, hop…) received since the last render frame. */
  events = 0;
  finishTime = 0;
  lastReceive = 0;

  reset(): void {
    this.buf.length = 0;
    this.events = 0;
    this.finishTime = 0;
  }

  push(d: number[]): void {
    if (!Array.isArray(d) || d.length < 20) return;
    const now = performance.now();
    this.lastReceive = now;
    this.buf.push({ t: now, d });
    if (this.buf.length > 40) this.buf.shift();
    this.events |= d[EV];
    if (d[FIN] > 0) this.finishTime = d[FIN];
  }

  /** Write the interpolated remote state into a (non-simulated) KartPhysics. */
  apply(k: KartPhysics, dt: number): void {
    const b = this.buf;
    if (b.length === 0) return;
    const rt = performance.now() - INTERP_DELAY;
    let a = b[0];
    let c = b[0];
    let f = 0;
    let extra = 0;
    if (rt >= b[b.length - 1].t) {
      a = c = b[b.length - 1];
      extra = Math.min(rt - a.t, MAX_EXTRAPOLATE) / 1000;
    } else if (rt > b[0].t) {
      for (let i = b.length - 2; i >= 0; i--) {
        if (b[i].t <= rt) {
          a = b[i];
          c = b[i + 1];
          f = (rt - a.t) / Math.max(1, c.t - a.t);
          break;
        }
      }
    }
    const A = a.d;
    const C = c.d;
    const lerp = (i: number) => A[i] + (C[i] - A[i]) * f;

    k.vx = lerp(VX);
    k.vz = lerp(VZ);
    k.position.set(lerp(X) + k.vx * extra, lerp(Y), lerp(Z) + k.vz * extra);
    k.prevPosition.copy(k.position); // already interpolated: no further alpha blending
    k.yaw = lerpAngle(A[YAW], C[YAW], f);
    k.prevYaw = k.yaw;
    k.slip = lerp(SLIP);
    k.prevSlip = k.slip;
    k.hopHeight = Math.max(0, lerp(HOP));
    k.steerSmoothed = lerp(STEER);
    k.throttle = lerp(THROT);
    k.driftDir = C[DDIR];
    k.driftStage = C[DSTAGE] as DriftStage;
    k.boostTimer = C[BOOST];
    k.boostStage = C[BSTAGE] as DriftStage;
    k.grounded = C[GROUND] === 1;
    k.wheelSpin += Math.hypot(k.vx, k.vz) * dt;
    k.track.project(k.position, k.proj, k.proj.index);
    k.lap.progress = lerp(PROG);
    k.lap.lapsCompleted = C[LAPS];
    k.lap.bestLapTime = C[BEST] > 0 ? C[BEST] : Infinity;
  }
}
