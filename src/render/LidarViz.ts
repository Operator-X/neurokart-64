import * as THREE from 'three';
import type { KartPhysics } from '../physics/KartPhysics.ts';
import { NUM_RAYS, RAY_ANGLES, RAY_RANGE } from '../ai/Sensors.ts';

/**
 * 3D visualisation of a kart's lidar fan: colour-coded rays (green = clear,
 * red = wall close), glowing hit markers and a faint sensor-cone fill.
 */
export class LidarViz {
  readonly group = new THREE.Group();
  private readonly lines: THREE.LineSegments;
  private readonly fan: THREE.Mesh;
  private readonly hits: THREE.Points;
  private readonly linePos = new Float32Array(NUM_RAYS * 2 * 3);
  private readonly lineCol = new Float32Array(NUM_RAYS * 2 * 3);
  private readonly fanPos = new Float32Array((NUM_RAYS - 1) * 3 * 3);
  private readonly fanCol = new Float32Array((NUM_RAYS - 1) * 3 * 3);
  private readonly hitPos = new Float32Array(NUM_RAYS * 3);
  private readonly hitCol = new Float32Array(NUM_RAYS * 3);
  private readonly ends = new Float32Array(NUM_RAYS * 3);
  private readonly c = new THREE.Color();

  constructor(scene: THREE.Scene, intensity = 1) {
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3).setUsage(THREE.DynamicDrawUsage));
    lg.setAttribute('color', new THREE.BufferAttribute(this.lineCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(
      lg,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 * intensity, toneMapped: false, depthWrite: false }),
    );

    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(this.fanPos, 3).setUsage(THREE.DynamicDrawUsage));
    fg.setAttribute('color', new THREE.BufferAttribute(this.fanCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.fan = new THREE.Mesh(
      fg,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.13 * intensity,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );

    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.BufferAttribute(this.hitPos, 3).setUsage(THREE.DynamicDrawUsage));
    hg.setAttribute('color', new THREE.BufferAttribute(this.hitCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.hits = new THREE.Points(
      hg,
      new THREE.PointsMaterial({
        size: 0.9,
        vertexColors: true,
        map: dotTexture(),
        transparent: true,
        opacity: intensity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    for (const o of [this.lines, this.fan, this.hits]) {
      o.frustumCulled = false;
      o.renderOrder = 4;
      this.group.add(o);
    }
    scene.add(this.group);
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }

  get visible(): boolean {
    return this.group.visible;
  }

  /**
   * @param origin interpolated kart position
   * @param yaw interpolated drive heading
   * @param rayDist ray lengths in metres (from the sensor pass)
   */
  update(kart: KartPhysics, origin: THREE.Vector3, yaw: number, rayDist: ArrayLike<number>): void {
    if (!this.group.visible) return;
    const track = kart.track;
    const ox = origin.x;
    const oy = origin.y + 0.55;
    const oz = origin.z;
    const hint = kart.proj.index;
    for (let r = 0; r < NUM_RAYS; r++) {
      const a = yaw + RAY_ANGLES[r];
      const d = rayDist[r];
      const ex = ox + Math.cos(a) * d;
      const ez = oz + Math.sin(a) * d;
      track.lateralFast(ex, ez, hint);
      const ey = track.pos[track.fastIndex * 3 + 1] + 0.55;
      this.ends.set([ex, ey, ez], r * 3);

      // green (far) → yellow → red (close)
      const n = Math.min(1, d / (RAY_RANGE * 0.7));
      this.c.setHSL(0.33 * n, 1, 0.55);
      const j = r * 6;
      this.linePos.set([ox, oy, oz, ex, ey, ez], j);
      this.lineCol.set([this.c.r * 0.5, this.c.g * 0.5, this.c.b * 0.5, this.c.r, this.c.g, this.c.b], j);
      this.hitPos.set([ex, ey, ez], r * 3);
      this.hitCol.set([this.c.r, this.c.g, this.c.b], r * 3);
    }
    for (let r = 0; r < NUM_RAYS - 1; r++) {
      const j = r * 9;
      this.fanPos.set([ox, oy, oz], j);
      this.fanPos.set(this.ends.subarray(r * 3, r * 3 + 3), j + 3);
      this.fanPos.set(this.ends.subarray(r * 3 + 3, r * 3 + 6), j + 6);
      this.fanCol.set([0.2, 0.8, 1, ...this.lineCol.subarray(r * 6 + 3, r * 6 + 6), ...this.lineCol.subarray(r * 6 + 9, r * 6 + 12)], j);
    }
    for (const o of [this.lines, this.fan, this.hits]) {
      const g = o.geometry;
      (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (g.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
  }
}

function dotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.8)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
