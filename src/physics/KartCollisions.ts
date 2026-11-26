import { KartEvent, type KartPhysics } from './KartPhysics.ts';

/**
 * Kart-vs-kart contact: circles in the XZ plane.
 * Separates overlapping karts equally and applies an impulse along the contact
 * normal (restitution 0.5), so bumping a rival is a shove, not a wall.
 */
const RESTITUTION = 0.5;

export function resolveKartCollisions(karts: readonly KartPhysics[]): void {
  for (let i = 0; i < karts.length; i++) {
    const a = karts[i];
    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j];
      const minD = a.tuning.radius + b.tuning.radius;
      const dx = b.position.x - a.position.x;
      const dz = b.position.z - a.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD || Math.abs(b.position.y - a.position.y) > 1.6) continue;
      const d = Math.sqrt(d2) || 1e-4;
      const nx = dx / d;
      const nz = dz / d;
      const push = (minD - d) / 2;
      a.position.x -= nx * push;
      a.position.z -= nz * push;
      b.position.x += nx * push;
      b.position.z += nz * push;

      const vrel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (vrel < 0) {
        const jImp = (-(1 + RESTITUTION) * vrel) / 2;
        a.vx -= jImp * nx;
        a.vz -= jImp * nz;
        b.vx += jImp * nx;
        b.vz += jImp * nz;
        a.events |= KartEvent.BUMP;
        b.events |= KartEvent.BUMP;
        a.lastBumpImpact = b.lastBumpImpact = -vrel;
      }
    }
  }
}
