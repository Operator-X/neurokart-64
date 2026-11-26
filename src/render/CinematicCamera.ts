import * as THREE from 'three';
import { lerpAngle } from '../physics/KartPhysics.ts';
import type { Race } from '../game/Race.ts';

/**
 * "Attract mode" director for the main menu: cuts between broadcast-style shots
 * of the AI karts racing behind the menu (chase, side tracking, orbit, fixed
 * trackside pan, aerial). The view is shifted right with a view offset so the
 * action isn't hidden behind the menu panel.
 */
type Shot = 'chase' | 'side' | 'orbit' | 'trackside' | 'aerial';
const SHOTS: Shot[] = ['chase', 'trackside', 'side', 'aerial', 'orbit'];
const SHOT_LEN = 6.5;

export class CinematicCamera {
  private readonly camera: THREE.PerspectiveCamera;
  private shotIndex = 0;
  private timer = 0;
  private targetSlot = 0;
  private yaw = 0;
  private orbit = 0;
  private readonly fixed = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private offsetApplied = false;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  /** Current shot and seconds into it (dev tooling / screenshots). */
  get shot(): { name: Shot; t: number } {
    return { name: SHOTS[this.shotIndex], t: this.timer };
  }

  /** Start from a fresh cut (call when the menu opens). */
  reset(race: Race): void {
    this.timer = 0;
    this.shotIndex = 0;
    this.cut(race);
  }

  private cut(race: Race): void {
    const order = race.standings();
    this.targetSlot = (this.targetSlot + 1) % Math.min(3, order.length);
    const r = order[this.targetSlot];
    const k = r.kart;
    this.yaw = k.yaw;
    this.orbit = k.yaw + Math.PI * 0.75;
    if (SHOTS[this.shotIndex] === 'trackside') {
      // Plant the camera beside the track ~45 m ahead and let the pack sweep past.
      const t = (k.proj.t + 45 / race.track.length) % 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      race.track.pointAt(t, side * (race.track.halfWidth[k.proj.index] + 5), this.fixed, 2.5);
    }
  }

  update(race: Race, positions: THREE.Vector3[], dt: number): void {
    this.timer += dt;
    if (this.timer >= SHOT_LEN) {
      this.timer = 0;
      this.shotIndex = (this.shotIndex + 1) % SHOTS.length;
      this.cut(race);
    }
    const order = race.standings();
    const r = order[Math.min(this.targetSlot, order.length - 1)];
    const k = r.kart;
    const p = positions[r.index];
    this.yaw = lerpAngle(this.yaw, k.yaw, 1 - Math.exp(-dt * 2.5));
    const fx = Math.cos(this.yaw);
    const fz = Math.sin(this.yaw);
    const cam = this.camera;
    let fov = 55;

    switch (SHOTS[this.shotIndex]) {
      case 'chase':
        cam.position.set(p.x - fx * 8.5, p.y + 2.4, p.z - fz * 8.5);
        this.look.set(p.x + fx * 6, p.y + 0.8, p.z + fz * 6);
        fov = 62;
        break;
      case 'side': {
        const s = 1 - this.timer / SHOT_LEN; // slow drift from front-quarter to side
        cam.position.set(p.x - fz * 7 + fx * (3 + s * 4), p.y + 1.4, p.z + fx * 7 + fz * (3 + s * 4));
        this.look.set(p.x + fx * 1.5, p.y + 0.7, p.z + fz * 1.5);
        fov = 48;
        break;
      }
      case 'orbit':
        this.orbit += dt * 0.35;
        cam.position.set(p.x + Math.cos(this.orbit) * 13, p.y + 5, p.z + Math.sin(this.orbit) * 13);
        this.look.set(p.x, p.y + 0.6, p.z);
        break;
      case 'trackside':
        cam.position.copy(this.fixed);
        this.look.set(p.x, p.y + 0.6, p.z);
        fov = 40 + Math.min(20, cam.position.distanceTo(p) * 0.4);
        break;
      case 'aerial':
        cam.position.set(p.x - fx * 26, p.y + 30, p.z - fz * 26);
        this.look.set(p.x + fx * 10, p.y, p.z + fz * 10);
        fov = 50;
        break;
    }
    cam.lookAt(this.look);
    if (Math.abs(cam.fov - fov) > 0.05) cam.fov += (fov - cam.fov) * Math.min(1, dt * 4);
    this.applyOffset();
  }

  private applyOffset(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w > 860) {
      this.camera.setViewOffset(w, h, -w * 0.17, 0, w, h);
      this.offsetApplied = true;
    } else if (this.offsetApplied) {
      this.camera.clearViewOffset();
      this.offsetApplied = false;
    }
    this.camera.updateProjectionMatrix();
  }

  /** Leave attract mode: restore a normal projection. */
  release(): void {
    if (this.offsetApplied) this.camera.clearViewOffset();
    this.offsetApplied = false;
    this.camera.fov = 65;
    this.camera.updateProjectionMatrix();
  }
}
