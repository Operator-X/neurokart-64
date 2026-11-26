import * as THREE from 'three';
import { KartEvent, lerpAngle, type KartPhysics } from '../physics/KartPhysics.ts';
import type { SparkSystem } from './Particles.ts';

/**
 * Procedural low-poly kart: extruded body, driver, rear wing, four wheels
 * (spinning, front ones steer), exhaust flames, neon underglow, blob shadow,
 * squash-and-stretch suspension and drift/wall spark emitters.
 *
 * Local frame: +X forward, +Y up, +Z right.
 */
export interface KartColors {
  body: number;
  accent: number;
  helmet: number;
}

const SPARK_COLORS = [new THREE.Color(0x9fe8ff), new THREE.Color(0xff8a1f), new THREE.Color(0xc04bff)];
const WHITE = new THREE.Color(0xffffff);
const FLAME_COLORS = [new THREE.Color(0xff7a1a), new THREE.Color(0xff9a2a), new THREE.Color(0xb44dff)];

export class KartMesh {
  readonly root = new THREE.Group();
  private readonly chassis = new THREE.Group();
  private readonly wheels: { mesh: THREE.Object3D; radius: number }[] = [];
  private readonly frontPivots: THREE.Group[] = [];
  private readonly flames: THREE.Mesh[] = [];
  private readonly flameMats: THREE.MeshBasicMaterial[] = [];
  private readonly underglow: THREE.Mesh;
  private readonly sparks: SparkSystem;
  private readonly upSmoothed = new THREE.Vector3(0, 1, 0);
  private squash = 0;
  private squashVel = 0;
  private roll = 0;
  private pitch = 0;
  private flare = 0;
  private sparkAccum = 0;
  private readonly tmpColor = new THREE.Color();
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly m4 = new THREE.Matrix4();
  private readonly rearContacts = [new THREE.Vector3(-0.75, 0.05, -0.74), new THREE.Vector3(-0.75, 0.05, 0.74)];

  constructor(colors: KartColors, sparks: SparkSystem) {
    this.sparks = sparks;
    this.root.add(this.chassis);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: colors.body,
      metalness: 0.35,
      roughness: 0.32,
      emissive: colors.body,
      emissiveIntensity: 0.18,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: colors.accent,
      metalness: 0.3,
      roughness: 0.4,
      emissive: colors.accent,
      emissiveIntensity: 0.35,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x15151f, metalness: 0.5, roughness: 0.5 });
    const glowMat = new THREE.MeshBasicMaterial({ color: colors.accent, toneMapped: false });

    // --- Body: extruded side profile (x forward, y up), extruded across z.
    const shape = new THREE.Shape();
    shape.moveTo(-1.02, 0.28);
    shape.lineTo(-1.02, 0.66);
    shape.lineTo(-0.62, 0.74);
    shape.lineTo(-0.2, 0.6);
    shape.lineTo(0.35, 0.58);
    shape.lineTo(1.0, 0.44);
    shape.lineTo(1.14, 0.3);
    shape.lineTo(1.0, 0.24);
    shape.lineTo(-0.9, 0.22);
    shape.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.86,
      bevelEnabled: true,
      bevelThickness: 0.07,
      bevelSize: 0.06,
      bevelSegments: 2,
    });
    bodyGeo.translate(0, 0, -0.43);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.castShadow = true;
    this.chassis.add(body);

    // Floor pan + side pods + bumper
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.1, 1.15), darkMat);
    floor.position.set(0, 0.22, 0);
    this.chassis.add(floor);
    for (const z of [-0.62, 0.62]) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.22), accentMat);
      pod.position.set(0.0, 0.38, z);
      this.chassis.add(pod);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.04, 0.23), glowMat);
      stripe.position.set(0.0, 0.5, z);
      this.chassis.add(stripe);
    }
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 1.36), accentMat);
    bumper.position.set(1.18, 0.27, 0);
    this.chassis.add(bumper);

    // Rear wing
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 1.42), accentMat);
    wing.position.set(-0.98, 1.02, 0);
    this.chassis.add(wing);
    const wingGlow = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 1.38), glowMat);
    wingGlow.position.set(-1.17, 1.02, 0);
    this.chassis.add(wingGlow);
    for (const z of [-0.4, 0.4]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.05), darkMat);
      strut.position.set(-0.95, 0.84, z);
      this.chassis.add(strut);
    }

    // Driver
    const suit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.26, 0.5, 10),
      new THREE.MeshStandardMaterial({ color: 0x2a2d48, roughness: 0.7 }),
    );
    suit.position.set(-0.38, 0.88, 0);
    this.chassis.add(suit);
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.25, 16, 12),
      new THREE.MeshStandardMaterial({ color: colors.helmet, metalness: 0.4, roughness: 0.25 }),
    );
    helmet.position.set(-0.34, 1.24, 0);
    helmet.castShadow = true;
    this.chassis.add(helmet);
    const visor = new THREE.Mesh(
      new THREE.SphereGeometry(0.255, 16, 8, -Math.PI * 0.35, Math.PI * 0.7, Math.PI * 0.35, Math.PI * 0.25),
      new THREE.MeshStandardMaterial({ color: 0x050510, emissive: 0x00e5ff, emissiveIntensity: 0.6, metalness: 0.9, roughness: 0.1 }),
    );
    visor.rotation.y = Math.PI / 2; // face +X
    visor.position.copy(helmet.position);
    this.chassis.add(visor);
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 16), darkMat);
    wheelRing.position.set(0.05, 0.86, 0);
    wheelRing.rotation.y = Math.PI / 2;
    wheelRing.rotation.x = 0.5;
    this.chassis.add(wheelRing);

    // Exhausts + flames
    const flameGeo = new THREE.ConeGeometry(0.11, 1, 10, 1, true);
    flameGeo.translate(0, 0.5, 0);
    flameGeo.rotateZ(Math.PI / 2); // apex now points −X (backwards)
    const coreGeo = new THREE.ConeGeometry(0.05, 0.7, 8, 1, true);
    coreGeo.translate(0, 0.35, 0);
    coreGeo.rotateZ(Math.PI / 2);
    for (const z of [-0.24, 0.24]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.3, 10, 1, true), darkMat);
      pipe.rotation.z = Math.PI / 2;
      pipe.position.set(-1.12, 0.48, z);
      this.chassis.add(pipe);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff7a1a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      });
      const flame = new THREE.Mesh(flameGeo, mat);
      flame.position.set(-1.26, 0.48, z);
      const core = new THREE.Mesh(
        coreGeo,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      );
      flame.add(core);
      this.chassis.add(flame);
      this.flames.push(flame);
      this.flameMats.push(mat);
    }

    // Wheels
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x0b0b10, roughness: 0.9 });
    const hubMat = new THREE.MeshStandardMaterial({ color: 0xd8dcff, metalness: 0.8, roughness: 0.25 });
    const makeWheel = (r: number, w: number): THREE.Group => {
      const g = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 18), tireMat);
      tire.rotation.x = Math.PI / 2;
      tire.castShadow = true;
      g.add(tire);
      for (const side of [-1, 1]) {
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, 0.02, 12), hubMat);
        hub.rotation.x = Math.PI / 2;
        hub.position.z = (side * w) / 2;
        g.add(hub);
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(r * 1.3, r * 0.18, 0.03), glowMat);
        spoke.position.z = side * (w / 2 + 0.005);
        g.add(spoke);
      }
      return g;
    };
    for (const [x, z, r, w, front] of [
      [-0.75, -0.74, 0.36, 0.34, false],
      [-0.75, 0.74, 0.36, 0.34, false],
      [0.8, -0.7, 0.3, 0.28, true],
      [0.8, 0.7, 0.3, 0.28, true],
    ] as const) {
      const wheel = makeWheel(r, w);
      if (front) {
        const pivot = new THREE.Group();
        pivot.position.set(x, r, z);
        pivot.add(wheel);
        this.root.add(pivot);
        this.frontPivots.push(pivot);
      } else {
        wheel.position.set(x, r, z);
        this.root.add(wheel);
      }
      this.wheels.push({ mesh: wheel, radius: r });
    }

    // Blob shadow + neon underglow (ground-aligned, not affected by squash).
    const shadowTex = radialTexture('rgba(0,0,0,0.85)', 'rgba(0,0,0,0)');
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.9, 1.9),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;
    shadow.renderOrder = 1;
    this.root.add(shadow);
    const glowTex = radialTexture('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)');
    this.underglow = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 2.4),
      new THREE.MeshBasicMaterial({
        map: glowTex,
        color: colors.accent,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -5,
      }),
    );
    this.underglow.rotation.x = -Math.PI / 2;
    this.underglow.position.y = 0.04;
    this.underglow.renderOrder = 1;
    this.root.add(this.underglow);
  }

  /** Consume physics events that drive visual reactions. */
  handleEvents(events: number, kart: KartPhysics): void {
    if (events & KartEvent.HOP) this.squashVel += 6; // stretch
    if (events & KartEvent.LAND) this.squashVel -= 7; // squash
    if (events & KartEvent.BOOST) this.flare = 1;
    if (events & KartEvent.STAGE_UP) this.burst(kart, SPARK_COLORS[kart.driftStage], 24);
    if (events & KartEvent.WALL && kart.lastWallImpact > 1.5) this.wallSparks(kart);
    if (events & KartEvent.BUMP && kart.lastBumpImpact > 2.5) this.burst(kart, WHITE, 12);
  }

  /**
   * @param alpha interpolation factor between the previous and current physics step
   */
  update(kart: KartPhysics, alpha: number, dt: number, elapsed: number): void {
    // --- Interpolated transform
    this.root.position.lerpVectors(kart.prevPosition, kart.position, alpha);
    const yaw = lerpAngle(kart.prevYaw, kart.yaw, alpha) + THREE.MathUtils.lerp(kart.prevSlip, kart.slip, alpha);
    this.upSmoothed.lerp(kart.proj.normal, 1 - Math.exp(-dt * 10)).normalize();
    const up = this.upSmoothed;
    const fwd = this.v1.set(Math.cos(yaw), 0, Math.sin(yaw));
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    const right = this.v2.crossVectors(fwd, up).normalize();
    this.m4.makeBasis(fwd, up, right);
    this.root.quaternion.setFromRotationMatrix(this.m4);

    // --- Suspension squash & stretch (damped spring)
    this.squashVel += (-120 * this.squash - 11 * this.squashVel) * dt;
    this.squash += this.squashVel * dt;
    const sq = THREE.MathUtils.clamp(this.squash, -0.35, 0.35);
    this.chassis.scale.set(1 - sq * 0.4, 1 + sq, 1 - sq * 0.4);

    // --- Body roll (lean out of turns) + pitch (accel / brake)
    const rollTarget = THREE.MathUtils.clamp(-kart.lateralG * 0.06, -0.14, 0.14);
    this.roll += (rollTarget - this.roll) * Math.min(1, dt * 8);
    const pitchTarget = kart.isBoosting ? 0.05 : kart.throttle > 0 ? 0.015 : -0.01;
    this.pitch += (pitchTarget - this.pitch) * Math.min(1, dt * 6);
    this.chassis.rotation.set(this.roll, 0, this.pitch);

    // --- Wheels
    for (const w of this.wheels) w.mesh.rotation.z = -kart.wheelSpin / w.radius;
    const steerVis = kart.isDrifting ? -kart.driftDir * 0.35 + kart.steerSmoothed * 0.2 : kart.steerSmoothed * 0.45;
    for (const p of this.frontPivots) p.rotation.y = -steerVis;

    // --- Exhaust flames
    this.flare = Math.max(0, this.flare - dt * 1.4);
    const boost = kart.isBoosting;
    const flicker = 0.85 + 0.3 * Math.sin(elapsed * 60 + Math.random());
    const len = (0.25 + kart.throttle * 0.25 + (boost ? 0.9 : 0) + this.flare * 0.8) * flicker;
    const flameCol = boost ? FLAME_COLORS[kart.boostStage] : FLAME_COLORS[0];
    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i];
      f.scale.set(len, 1 + (boost ? 0.5 : 0) + this.flare * 0.6, 1 + (boost ? 0.5 : 0) + this.flare * 0.6);
      this.flameMats[i].color.copy(flameCol);
      this.flameMats[i].opacity = 0.55 + 0.35 * Math.min(1, len);
    }
    (this.underglow.material as THREE.MeshBasicMaterial).opacity = 0.35 + (boost ? 0.35 : 0) + this.flare * 0.3;

    // --- Drift sparks from rear tyres
    if (kart.isDrifting && kart.grounded) {
      this.sparkAccum += dt * (kart.driftStage === 0 ? 50 : 90);
      while (this.sparkAccum >= 1) {
        this.sparkAccum -= 1;
        this.emitDriftSpark(kart, elapsed);
      }
    } else {
      this.sparkAccum = 0;
    }
  }

  private sparkColor(kart: KartPhysics, elapsed: number): THREE.Color {
    if (kart.driftStage === 2) {
      // Ultra: rainbow-shifting purple sparks
      return this.tmpColor.setHSL((0.75 + Math.sin(elapsed * 9 + Math.random() * 2) * 0.12 + 1) % 1, 1, 0.62);
    }
    return this.tmpColor.copy(SPARK_COLORS[kart.driftStage]).lerp(WHITE, Math.random() * 0.3);
  }

  private emitDriftSpark(kart: KartPhysics, elapsed: number): void {
    // Sparks come off the outside rear wheel more strongly.
    const outer = kart.driftDir > 0 ? 0 : 1;
    const idx = Math.random() < 0.7 ? outer : 1 - outer;
    const p = this.v3.copy(this.rearContacts[idx]);
    this.root.localToWorld(p);
    const c = this.sparkColor(kart, elapsed);
    const back = -6 - Math.random() * 4;
    const yaw = kart.yaw;
    const side = (Math.random() - 0.5) * 5;
    this.sparks.emit(
      p.x,
      p.y,
      p.z,
      kart.vx * 0.6 + Math.cos(yaw) * back - Math.sin(yaw) * side,
      2 + Math.random() * 3.5,
      kart.vz * 0.6 + Math.sin(yaw) * back + Math.cos(yaw) * side,
      c,
      0.25 + Math.random() * 0.25,
      kart.driftStage === 0 ? 0.16 : 0.24,
    );
  }

  private burst(kart: KartPhysics, color: THREE.Color, n: number): void {
    for (const contact of this.rearContacts) {
      const p = this.v3.copy(contact);
      this.root.localToWorld(p);
      for (let i = 0; i < n / 2; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 3 + Math.random() * 5;
        this.sparks.emit(p.x, p.y + 0.2, p.z, kart.vx * 0.8 + Math.cos(a) * sp, 2 + Math.random() * 5, kart.vz * 0.8 + Math.sin(a) * sp, color, 0.35 + Math.random() * 0.3, 0.3);
      }
    }
  }

  private wallSparks(kart: KartPhysics): void {
    const n = kart.lastWallNormal;
    const p = kart.position;
    const count = Math.min(40, 6 + Math.round(kart.lastWallImpact * 2.5));
    const col = this.tmpColor.set(0xfff1a8);
    for (let i = 0; i < count; i++) {
      const sp = 3 + Math.random() * 8;
      this.sparks.emit(
        p.x + n.x * 0.9,
        p.y + 0.5 + Math.random() * 0.4,
        p.z + n.z * 0.9,
        kart.vx * 0.5 - n.x * sp * 0.5 + (Math.random() - 0.5) * 6,
        2 + Math.random() * 6,
        kart.vz * 0.5 - n.z * sp * 0.5 + (Math.random() - 0.5) * 6,
        col,
        0.3 + Math.random() * 0.35,
        0.22,
      );
    }
  }
}

/** Floating name tag (canvas sprite) for rival karts. */
export function makeNameTag(name: string, color: number): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(6,7,13,0.65)';
  ctx.beginPath();
  ctx.roundRect(8, 10, 240, 44, 22);
  ctx.fill();
  ctx.strokeStyle = '#' + color.toString(16).padStart(6, '0');
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 26px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
  sprite.scale.set(2.6, 0.65, 1);
  sprite.position.set(0, 2.25, 0);
  sprite.renderOrder = 6;
  return sprite;
}

function radialTexture(inner: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
