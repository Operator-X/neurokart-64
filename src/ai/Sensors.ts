import type { KartPhysics } from '../physics/KartPhysics.ts';
import { TRACK_CURB_WIDTH } from '../track/trackLayout.ts';

/**
 * Lidar-style sensor suite (7 inputs per kart):
 *   [0..4] five forward-fan raycasts (−60°, −25°, 0°, +25°, +60° from the drive
 *          heading), distance to the barrier normalised to [0, 1] by RAY_RANGE
 *   [5]    forward speed / maxSpeed
 *   [6]    yaw rate / max turn rate (angular velocity; large while drifting)
 *
 * Rays are marched through track space: each step asks the spline for the
 * lateral offset of the sample point (O(1) local search) and stops when it
 * passes the collision limit, then linearly interpolates the exact crossing.
 */
export const RAY_ANGLES_DEG = [-60, -25, 0, 25, 60] as const;
export const RAY_ANGLES = RAY_ANGLES_DEG.map((d) => (d * Math.PI) / 180);
export const RAY_RANGE = 50;
export const NUM_RAYS = RAY_ANGLES.length;
export const NUM_INPUTS = NUM_RAYS + 2;
const STEP = 2.5;

export function senseInto(kart: KartPhysics, out: Float32Array, rayDist?: Float32Array): void {
  const track = kart.track;
  const px = kart.position.x;
  const pz = kart.position.z;
  const radius = kart.tuning.radius;
  const startHint = kart.proj.index;
  const startExcess = Math.abs(kart.proj.lateral) - (kart.proj.halfWidth + TRACK_CURB_WIDTH - radius);

  for (let r = 0; r < NUM_RAYS; r++) {
    const a = kart.yaw + RAY_ANGLES[r];
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    let hint = startHint;
    let prevExcess = Math.min(startExcess, -1e-3);
    let hit = RAY_RANGE;
    for (let d = STEP; d <= RAY_RANGE + 1e-6; d += STEP) {
      const lat = track.lateralFast(px + dx * d, pz + dz * d, hint);
      hint = track.fastIndex;
      const excess = Math.abs(lat) - (track.halfWidth[hint] + TRACK_CURB_WIDTH - radius);
      if (excess >= 0) {
        hit = d - STEP + (STEP * -prevExcess) / (excess - prevExcess);
        break;
      }
      prevExcess = excess;
    }
    out[r] = hit / RAY_RANGE;
    if (rayDist) rayDist[r] = hit;
  }
  const max = kart.tuning.maxSpeed;
  out[NUM_RAYS] = Math.max(-0.5, Math.min(1.5, kart.forwardSpeed / max));
  out[NUM_RAYS + 1] = Math.max(-1.5, Math.min(1.5, kart.yawRate / kart.tuning.turnRate));
}
