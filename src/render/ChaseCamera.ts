import * as THREE from 'three';
import type { KartPhysics } from '../physics/KartPhysics.ts';

/**
 * Spring-damped third-person chase camera.
 *  - Critically-damped spring on position (semi-implicit Euler, sub-stepped).
 *  - Follows the drive heading, so a drifting kart is seen sliding at an angle.
 *  - Rolls slightly into turns and with the road bank.
 *  - FOV widens with speed and kicks out to ~78° during mini-turbo boosts.
 */
const BASE_FOV = 65;
const BOOST_FOV = 78;

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  private readonly pos = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly desired = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private camYaw = 0;
  private roll = 0;
  private fovKick = 0;
  private stiffness = 70;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  kick(strength = 1): void {
    this.fovKick = Math.max(this.fovKick, strength);
  }

  private computeTargets(kart: KartPhysics, kartPos: THREE.Vector3): void {
    const speedN = THREE.MathUtils.clamp(kart.speed / kart.tuning.maxSpeed, 0, 1.5);
    const fx = Math.cos(this.camYaw);
    const fz = Math.sin(this.camYaw);
    const n = kart.proj.normal;
    const dist = 6.4 + speedN * 1.3;
    const height = 2.5 + speedN * 0.2;
    // Hops shouldn't bob the camera much: use the ground height, not the kart height.
    const groundY = kartPos.y - kart.hopHeight * 0.75;
    this.desired.set(kartPos.x - fx * dist, groundY, kartPos.z - fz * dist).addScaledVector(n, height);
    this.lookTarget.set(kartPos.x + fx * 4.5, groundY, kartPos.z + fz * 4.5).addScaledVector(n, 1.1);
  }

  snap(kart: KartPhysics, kartPos: THREE.Vector3): void {
    this.camYaw = kart.yaw;
    this.computeTargets(kart, kartPos);
    this.pos.copy(this.desired);
    this.vel.set(0, 0, 0);
    this.look.copy(this.lookTarget);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
  }

  update(kart: KartPhysics, kartPos: THREE.Vector3, dt: number): void {
    if (kart.falling) {
      // Hold position and watch the kart drop into the void.
      this.look.lerp(kartPos, 1 - Math.exp(-10 * dt));
      this.camera.lookAt(this.look);
      return;
    }
    // Heading follows the drive yaw with slight lag (more lag while drifting).
    const lag = kart.isDrifting ? 4.5 : 7;
    let d = kart.yaw - this.camYaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.camYaw += d * (1 - Math.exp(-lag * dt));

    this.computeTargets(kart, kartPos);

    // Sub-stepped critically damped spring.
    const k = this.stiffness;
    const c = 2 * Math.sqrt(k);
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.tmp.subVectors(this.desired, this.pos).multiplyScalar(k).addScaledVector(this.vel, -c);
      this.vel.addScaledVector(this.tmp, h);
      this.pos.addScaledVector(this.vel, h);
    }
    // Never let the camera fall far behind at boost speeds.
    const maxLag = 4;
    this.tmp.subVectors(this.pos, this.desired);
    if (this.tmp.length() > maxLag) this.pos.copy(this.desired).addScaledVector(this.tmp.normalize(), maxLag);

    this.look.lerp(this.lookTarget, 1 - Math.exp(-14 * dt));

    // Up vector: half world-up, half road normal, then roll into the turn.
    this.up.set(0, 1, 0).lerp(kart.proj.normal, 0.5).normalize();
    const rollTarget = -kart.steerSmoothed * 0.035 - kart.slip * 0.12;
    this.roll += (rollTarget - this.roll) * (1 - Math.exp(-5 * dt));

    this.camera.position.copy(this.pos);
    this.camera.up.copy(this.up);
    this.camera.lookAt(this.look);
    this.q.setFromAxisAngle(this.tmp.set(0, 0, 1), this.roll);
    this.camera.quaternion.multiply(this.q);

    // FOV: speed + boost
    this.fovKick = Math.max(0, this.fovKick - dt * 1.2);
    const speedN = THREE.MathUtils.clamp(kart.speed / kart.tuning.maxSpeed, 0, 1.4);
    const target = Math.min(
      BOOST_FOV,
      BASE_FOV + speedN * 3 + (kart.isBoosting ? BOOST_FOV - BASE_FOV - 3 : 0) + this.fovKick * 4,
    );
    const fov = this.camera.fov + (target - this.camera.fov) * (1 - Math.exp(-6 * dt));
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
